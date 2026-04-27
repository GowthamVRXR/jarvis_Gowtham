import React, { useCallback, useEffect, useRef, useState } from "react";

type TerminalSessionInfo = {
  sessionId: string;
  conversationId: string;
  command: string;
  cwd: string;
  startedAt: number;
  pid?: number;
};

type TerminalPanelProps = {
  conversationId: string | null;
  /** Live WS instance from useWebSocket. */
  ws: WebSocket | null;
  /** Last terminal_out / terminal_started / terminal_exit / terminal_error payload from the WS hook. */
  terminalEvents: TerminalEvent[];
};

export type TerminalEvent =
  | { kind: "started"; sessionId: string; conversationId: string; command: string; cwd: string; ts: number }
  | { kind: "out"; sessionId: string; conversationId: string; stream: "stdout" | "stderr"; data: string; ts: number }
  | { kind: "exit"; sessionId: string; conversationId: string; code: number | null; ts: number }
  | { kind: "error"; message: string; ts: number };

export function TerminalPanel({ conversationId, ws, terminalEvents }: TerminalPanelProps) {
  const [command, setCommand] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState<number>(-1);
  const [activeSession, setActiveSession] = useState<TerminalSessionInfo | null>(null);
  const [lines, setLines] = useState<{ stream: "stdout" | "stderr" | "system"; data: string; ts: number }[]>([]);
  const outRef = useRef<HTMLDivElement | null>(null);

  // Append events from WS to local buffer for the active session.
  useEffect(() => {
    if (terminalEvents.length === 0) return;
    const last = terminalEvents[terminalEvents.length - 1];
    if (!last) return;
    if (last.kind === "started" && last.conversationId === conversationId) {
      setActiveSession({
        sessionId: last.sessionId,
        conversationId: last.conversationId,
        command: last.command,
        cwd: last.cwd,
        startedAt: last.ts,
      });
      setLines((prev) => [...prev, { stream: "system", data: `$ ${last.command}\n`, ts: last.ts }]);
    } else if (last.kind === "out" && last.conversationId === conversationId) {
      setLines((prev) => {
        const next = [...prev, { stream: last.stream, data: last.data, ts: last.ts }];
        // Cap buffer to keep DOM responsive.
        return next.length > 2000 ? next.slice(-1500) : next;
      });
    } else if (last.kind === "exit" && last.conversationId === conversationId) {
      setLines((prev) => [...prev, { stream: "system", data: `[exit ${last.code ?? "?"}]\n`, ts: last.ts }]);
      setActiveSession(null);
    } else if (last.kind === "error") {
      setLines((prev) => [...prev, { stream: "system", data: `[error] ${last.message}\n`, ts: last.ts }]);
    }
  }, [terminalEvents, conversationId]);

  // Auto-scroll to bottom on new output.
  useEffect(() => {
    const el = outRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const sendWS = useCallback((type: string, payload: Record<string, unknown>) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify({ type, payload, id: crypto.randomUUID(), timestamp: Date.now() }));
    return true;
  }, [ws]);

  const runCommand = useCallback(() => {
    const cmd = command.trim();
    if (!cmd) return;
    if (!conversationId) {
      setLines((prev) => [...prev, { stream: "system", data: "[error] No chat selected\n", ts: Date.now() }]);
      return;
    }
    if (activeSession) {
      // Forward as stdin to the running process.
      sendWS("terminal_input", { sessionId: activeSession.sessionId, data: cmd + "\n" });
      setLines((prev) => [...prev, { stream: "system", data: `> ${cmd}\n`, ts: Date.now() }]);
    } else {
      const ok = sendWS("terminal_start", { conversationId, command: cmd });
      if (!ok) {
        setLines((prev) => [...prev, { stream: "system", data: "[error] WebSocket not connected\n", ts: Date.now() }]);
      }
    }
    setHistory((h) => (h[h.length - 1] === cmd ? h : [...h, cmd]).slice(-100));
    setHistIdx(-1);
    setCommand("");
  }, [command, conversationId, activeSession, sendWS]);

  const stopActive = useCallback((signal: "SIGTERM" | "SIGKILL" = "SIGTERM") => {
    if (!activeSession) return;
    sendWS("terminal_stop", { sessionId: activeSession.sessionId, signal });
  }, [activeSession, sendWS]);

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); runCommand(); return; }
    if (e.ctrlKey && e.key.toLowerCase() === "c" && activeSession) {
      e.preventDefault();
      stopActive();
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (history.length === 0) return;
      const next = histIdx < 0 ? history.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(next);
      setCommand(history[next] ?? "");
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (histIdx < 0) return;
      const next = histIdx + 1;
      if (next >= history.length) {
        setHistIdx(-1);
        setCommand("");
      } else {
        setHistIdx(next);
        setCommand(history[next] ?? "");
      }
    }
  };

  return (
    <section style={containerStyle}>
      <div style={headerStyle}>
        <span style={{ fontSize: 11, fontWeight: 600, color: "rgba(255,255,255,0.85)", letterSpacing: 0.4 }}>TERMINAL</span>
        {activeSession ? (
          <span style={{ fontSize: 10, color: "#86EFAC", fontFamily: "ui-monospace, monospace" }}>
            ● running ({activeSession.command.slice(0, 40)}{activeSession.command.length > 40 ? "…" : ""})
          </span>
        ) : (
          <span style={{ fontSize: 10, color: "rgba(255,255,255,0.4)" }}>idle</span>
        )}
        <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
          {activeSession && (
            <>
              <button onClick={() => stopActive("SIGTERM")} style={smBtn} title="Send SIGTERM">stop</button>
              <button onClick={() => stopActive("SIGKILL")} style={{ ...smBtn, color: "#FCA5A5" }} title="Send SIGKILL">kill</button>
            </>
          )}
          <button onClick={() => setLines([])} style={smBtn} title="Clear output">clear</button>
        </div>
      </div>

      <div ref={outRef} style={outputStyle}>
        {lines.length === 0
          ? (
              <div style={emptyOutStyle}>
                {conversationId ? (
                  <>
                    <div style={{ color: "rgba(255,255,255,0.7)", fontSize: 12, marginBottom: 6 }}>
                      Terminal ready — type a command and press Enter.
                    </div>
                    <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", marginBottom: 10 }}>
                      Quick start:
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {QUICK_CMDS.map((c) => (
                        <button
                          key={c}
                          style={chipBtn}
                          onClick={() => setCommand(c)}
                          title={`Insert: ${c}`}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <div style={{ color: "rgba(255,255,255,0.55)", fontSize: 12 }}>
                    No chat selected. Pick (or create) a chat in the left sidebar
                    and bind it to a folder via <b>📁 Folder</b>, then come back here.
                  </div>
                )}
              </div>
            )
          : lines.map((l, i) => (
              <span key={i} style={{
                color: l.stream === "stderr" ? "#FCA5A5" : l.stream === "system" ? "rgba(167,139,250,0.85)" : "#E5E7EB",
                whiteSpace: "pre-wrap",
              }}>
                {l.data}
              </span>
            ))}
      </div>

      <div style={inputRowStyle}>
        <span style={{ color: activeSession ? "#86EFAC" : "rgba(167,139,250,0.85)", fontFamily: "ui-monospace, monospace", fontSize: 12 }}>
          {activeSession ? ">" : "$"}
        </span>
        <input
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={onKey}
          placeholder={activeSession ? "stdin to running process" : "command (e.g. `git status`)"}
          spellCheck={false}
          disabled={!conversationId}
          style={inputStyle}
        />
        <button onClick={runCommand} disabled={!command.trim() || !conversationId} style={runBtn}>
          {activeSession ? "send" : "run"}
        </button>
      </div>
    </section>
  );
}

const containerStyle: React.CSSProperties = {
  display: "flex", flexDirection: "column", height: "100%",
  background: "#06060A", borderTop: "1px solid rgba(255,255,255,0.06)",
};

const headerStyle: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 10,
  padding: "6px 12px", borderBottom: "1px solid rgba(255,255,255,0.05)",
};

const outputStyle: React.CSSProperties = {
  flex: 1, overflowY: "auto", padding: "8px 12px",
  fontFamily: "ui-monospace, SF Mono, Menlo, monospace",
  fontSize: 12, lineHeight: 1.45, color: "#E5E7EB",
};

const inputRowStyle: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 6,
  padding: "6px 10px", borderTop: "1px solid rgba(255,255,255,0.05)",
  background: "rgba(0,0,0,0.4)",
};

const inputStyle: React.CSSProperties = {
  flex: 1, background: "transparent", border: "none", outline: "none",
  color: "#E5E7EB", fontFamily: "ui-monospace, monospace", fontSize: 12.5,
};

const runBtn: React.CSSProperties = {
  background: "rgba(139,92,246,0.22)", border: "1px solid rgba(139,92,246,0.35)",
  color: "#E9D5FF", borderRadius: 5, padding: "3px 12px",
  cursor: "pointer", fontSize: 11,
};

const smBtn: React.CSSProperties = {
  background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)",
  color: "rgba(255,255,255,0.78)", borderRadius: 5, cursor: "pointer",
  fontSize: 11, padding: "3px 8px",
};

const emptyOutStyle: React.CSSProperties = {
  display: "flex", flexDirection: "column",
  padding: 4,
};

const chipBtn: React.CSSProperties = {
  background: "rgba(139,92,246,0.12)",
  border: "1px solid rgba(139,92,246,0.3)",
  color: "#E9D5FF",
  borderRadius: 5, cursor: "pointer",
  fontSize: 11, padding: "3px 8px",
  fontFamily: "ui-monospace, monospace",
};

const QUICK_CMDS = [
  "git status",
  "ls",
  "bun install",
  "bun run dev",
  "npm install",
  "npm run dev",
];
