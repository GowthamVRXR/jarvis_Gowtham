/**
 * TerminalService — streaming exec sessions for the workspace terminal.
 *
 * Each "session" is a long-lived child process started in a project directory.
 * Stdout/stderr are streamed back to listeners line-by-line; the caller can
 * write to stdin or kill the process.
 *
 * This is *not* a full PTY — there is no termios, no escape-code interpretation,
 * no resize signalling. For Cowork's use case (running dev servers, npm/bun/git
 * commands, simple REPLs) line-buffered exec is enough and avoids native deps
 * (`node-pty` requires a build toolchain on Windows).
 *
 * Sessions are scoped per-conversation: callers pass the conversation id when
 * starting one and the service tracks them for cleanup. The cwd defaults to the
 * conversation's bound project_dir but the API caller must do that lookup.
 */

import { spawn, type Subprocess } from 'bun';
import { normalizeRoot } from './workspace-fs.ts';

export type TerminalSessionInfo = {
  sessionId: string;
  conversationId: string;
  command: string;
  cwd: string;
  startedAt: number;
  pid: number | undefined;
};

type InternalSession = TerminalSessionInfo & {
  proc: Subprocess<'pipe', 'pipe', 'pipe'>;
};

export type TerminalEvent =
  | { kind: 'started'; session: TerminalSessionInfo }
  | { kind: 'out'; sessionId: string; conversationId: string; stream: 'stdout' | 'stderr'; data: string }
  | { kind: 'exit'; sessionId: string; conversationId: string; code: number | null; signal?: string | null };

export type TerminalListener = (event: TerminalEvent) => void;

export type StartOptions = {
  conversationId: string;
  command: string;
  cwd: string;
  env?: Record<string, string>;
  /** Optional explicit session id (used when client wants to reuse one). */
  sessionId?: string;
};

export class TerminalService {
  private sessions = new Map<string, InternalSession>();
  private listeners = new Set<TerminalListener>();

  addListener(fn: TerminalListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(event: TerminalEvent): void {
    for (const l of this.listeners) {
      try { l(event); } catch (err) {
        console.error('[TerminalService] listener error:', err);
      }
    }
  }

  /** List currently-running sessions (without the live process handle). */
  list(filter?: { conversationId?: string }): TerminalSessionInfo[] {
    const out: TerminalSessionInfo[] = [];
    for (const s of this.sessions.values()) {
      if (filter?.conversationId && s.conversationId !== filter.conversationId) continue;
      out.push({
        sessionId: s.sessionId,
        conversationId: s.conversationId,
        command: s.command,
        cwd: s.cwd,
        startedAt: s.startedAt,
        pid: s.pid,
      });
    }
    return out;
  }

  /**
   * Start a new shell session running `command` in `cwd`.
   * Throws on spawn failure; otherwise returns session info.
   */
  start(opts: StartOptions): TerminalSessionInfo {
    if (!opts.command || typeof opts.command !== 'string') {
      throw new Error('command is required');
    }
    if (!opts.cwd) {
      throw new Error('cwd is required');
    }
    const cwd = normalizeRoot(opts.cwd);

    // Use the system shell so callers can write things like `npm install && bun run dev`.
    const isWin = process.platform === 'win32';
    const shell = isWin ? (process.env.ComSpec ?? 'cmd.exe') : (process.env.SHELL ?? '/bin/sh');
    const flag = isWin ? '/c' : '-c';

    let proc: Subprocess<'pipe', 'pipe', 'pipe'>;
    try {
      proc = spawn({
        cmd: [shell, flag, opts.command],
        cwd,
        env: { ...process.env, ...(opts.env ?? {}), TERM: 'dumb', NO_COLOR: '1' },
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'pipe',
      });
    } catch (err) {
      throw new Error(`Failed to spawn '${opts.command}': ${err instanceof Error ? err.message : String(err)}`);
    }

    const sessionId = opts.sessionId ?? crypto.randomUUID();
    const session: InternalSession = {
      sessionId,
      conversationId: opts.conversationId,
      command: opts.command,
      cwd,
      startedAt: Date.now(),
      pid: proc.pid,
      proc,
    };
    this.sessions.set(sessionId, session);

    this.emit({
      kind: 'started',
      session: {
        sessionId, conversationId: opts.conversationId, command: opts.command,
        cwd, startedAt: session.startedAt, pid: proc.pid,
      },
    });

    // Pipe stdout / stderr asynchronously.
    void this.pumpStream(session, proc.stdout, 'stdout');
    void this.pumpStream(session, proc.stderr, 'stderr');

    // Cleanup on exit.
    proc.exited.then((code) => {
      this.sessions.delete(sessionId);
      this.emit({
        kind: 'exit',
        sessionId,
        conversationId: opts.conversationId,
        code: code ?? null,
        signal: (proc as { signalCode?: string | null }).signalCode ?? null,
      });
    }).catch((err) => {
      console.error('[TerminalService] proc.exited error:', err);
      this.sessions.delete(sessionId);
      this.emit({
        kind: 'exit',
        sessionId,
        conversationId: opts.conversationId,
        code: null,
        signal: null,
      });
    });

    return {
      sessionId,
      conversationId: opts.conversationId,
      command: opts.command,
      cwd,
      startedAt: session.startedAt,
      pid: proc.pid,
    };
  }

  private async pumpStream(
    session: InternalSession,
    stream: ReadableStream<Uint8Array> | undefined | null,
    kind: 'stdout' | 'stderr',
  ): Promise<void> {
    if (!stream) return;
    const decoder = new TextDecoder('utf-8');
    const reader = stream.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        if (text.length === 0) continue;
        this.emit({
          kind: 'out',
          sessionId: session.sessionId,
          conversationId: session.conversationId,
          stream: kind,
          data: text,
        });
      }
      // Flush any remaining decoder state.
      const tail = decoder.decode();
      if (tail) {
        this.emit({
          kind: 'out',
          sessionId: session.sessionId,
          conversationId: session.conversationId,
          stream: kind,
          data: tail,
        });
      }
    } catch (err) {
      // Reader errors are expected when the process exits — log only if unexpected.
      if (this.sessions.has(session.sessionId)) {
        console.error(`[TerminalService] ${kind} pump error:`, err);
      }
    } finally {
      try { reader.releaseLock(); } catch { /* ignore */ }
    }
  }

  /** Write text to a session's stdin. Returns false if session is gone or write fails. */
  input(sessionId: string, data: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    const stdin = session.proc.stdin as { write?: (chunk: string) => unknown } | null;
    if (!stdin || typeof stdin.write !== 'function') return false;
    try {
      stdin.write(data);
      return true;
    } catch (err) {
      console.error('[TerminalService] stdin write failed:', err);
      return false;
    }
  }

  /** Kill a session. Returns true if a session was found and signalled. */
  stop(sessionId: string, signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    try {
      session.proc.kill(signal);
    } catch (err) {
      console.error('[TerminalService] kill failed:', err);
    }
    return true;
  }

  /** Kill every session in the given conversation. */
  stopByConversation(conversationId: string): number {
    let n = 0;
    for (const s of this.sessions.values()) {
      if (s.conversationId === conversationId) {
        if (this.stop(s.sessionId)) n++;
      }
    }
    return n;
  }

  /** Kill every session — call on shutdown. */
  shutdown(): void {
    for (const s of [...this.sessions.values()]) {
      try { s.proc.kill('SIGTERM'); } catch { /* ignore */ }
    }
    this.sessions.clear();
    this.listeners.clear();
  }
}

/** Process-wide singleton — created lazily by getTerminalService(). */
let _instance: TerminalService | null = null;

/** Get (or create) the process-wide TerminalService singleton. */
export function getTerminalService(): TerminalService {
  if (!_instance) _instance = new TerminalService();
  return _instance;
}
