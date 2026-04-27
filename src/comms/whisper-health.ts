/**
 * Whisper STT startup health check.
 *
 * The Antigravity-style setup runs whisper.cpp (or an OpenAI-compatible STT)
 * as a local sidecar on port 8000 / 8080. On daemon boot we want a quick,
 * non-blocking "is it answering?" probe so voice input failures are obvious
 * in the logs instead of showing up the first time the user tries to talk.
 *
 * The probe:
 *   - is deliberately short (1.5s default) so it never stalls startup
 *   - accepts any 2xx/4xx response as "server is up" (4xx may be a 404 on the
 *     health path but still proves the socket is bound + accepting HTTP)
 *   - phrases log output in JARVIS's voice — not "OK/FAIL".
 */

export interface WhisperHealthOpts {
  /** Candidate URLs to probe. First one that responds wins. */
  urls: string[];
  /** Max wait per candidate in ms. */
  timeoutMs?: number;
}

export interface WhisperHealthResult {
  ok: boolean;
  reachableUrl: string | null;
  status: number | null;
  errors: string[];
}

/**
 * Fetch a URL with a hard timeout. Returns null on failure.
 */
async function timedFetch(url: string, timeoutMs: number): Promise<Response | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { method: 'GET', signal: ctl.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probe a list of candidate Whisper endpoints. Returns the first reachable one.
 * "Reachable" means we got any HTTP response back (even a 404 or 405 — that still
 * proves the server is running; it just doesn't speak the exact route we tried).
 */
export async function probeWhisper(opts: WhisperHealthOpts): Promise<WhisperHealthResult> {
  const timeoutMs = opts.timeoutMs ?? 1500;
  const errors: string[] = [];

  for (const url of opts.urls) {
    const res = await timedFetch(url, timeoutMs);
    if (!res) {
      errors.push(`${url}: no response (timeout or connection refused)`);
      continue;
    }
    // A 2xx or even a 404/405 proves the server is running. 5xx means the
    // server is up but unhealthy — still report reachable + show the status.
    return { ok: true, reachableUrl: url, status: res.status, errors };
  }

  return { ok: false, reachableUrl: null, status: null, errors };
}

/**
 * Build the standard set of candidate URLs from the configured STT endpoint.
 * Works whether the user gave us a bare host, a host+port, or a full path.
 */
export function buildWhisperCandidates(configured?: string): string[] {
  const raw = (configured ?? '').trim() || 'http://127.0.0.1:8000';
  // Strip trailing slash
  const base = raw.replace(/\/+$/, '');
  const out = new Set<string>();
  // If the configured URL already has a path, try it first
  if (/\/[a-zA-Z]/.test(new URL(base).pathname)) {
    out.add(base);
  }
  // Then try common STT routes
  out.add(`${base.replace(/\/api\/stt$/, '')}/api/stt`);
  out.add(`${base.replace(/\/api\/stt$/, '')}/health`);
  out.add(`${base.replace(/\/api\/stt$/, '')}/`);
  // Also fall back to the Antigravity default port 8000 if someone configured 8080
  if (!/:8000(\/|$)/.test(base)) {
    out.add('http://127.0.0.1:8000/api/stt');
  }
  return Array.from(out);
}

/**
 * Convenience: run the probe and log a human-voiced summary. Non-throwing.
 * Returns the result so the daemon can decide whether to surface a warning.
 */
export async function runWhisperHealthCheck(configured?: string, timeoutMs = 1500): Promise<WhisperHealthResult> {
  const urls = buildWhisperCandidates(configured);
  const result = await probeWhisper({ urls, timeoutMs });

  if (result.ok && result.reachableUrl) {
    const code = result.status ?? 0;
    if (code >= 200 && code < 400) {
      console.log(`[Whisper] Ready to listen — ${result.reachableUrl} answered (HTTP ${code})`);
    } else {
      console.log(`[Whisper] Reachable but returned HTTP ${code} at ${result.reachableUrl} — voice input should still work.`);
    }
  } else {
    console.warn('[Whisper] No response from local STT. Voice input will fail until it\'s up. Tried:');
    for (const e of result.errors) {
      console.warn(`  · ${e}`);
    }
    console.warn('[Whisper] Start it with the Antigravity whisper sidecar (default http://127.0.0.1:8000/api/stt).');
  }

  return result;
}
