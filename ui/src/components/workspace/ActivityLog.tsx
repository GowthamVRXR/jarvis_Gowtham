import React, { useEffect, useMemo, useRef } from "react";
import type { ChatMessage, AgentActivityEvent, TerminalEvent } from "../../hooks/useWebSocket";

type ActivityLogProps = {
  messages: ChatMessage[];
  agentActivity: AgentActivityEvent[];
  terminalEvents: TerminalEvent[];
  /** Optional max number of items to render (default 200). */
  maxItems?: number;
};

type Entry = {
  id: string;
  ts: number;
  kind: "tool" | "sub-text" | "sub-tool" | "sub-done" | "term-start" | "term-exit" | "term-error" | "msg-start" | "msg-done";
  title: string;
  detail?: string;
  agent?: string;
  status?: "running" | "done" | "error";
};

/**
 * Flat live feed of "what JARVIS is doing right now" — tool calls from the
 * primary agent, sub-agent text/tool/done events, and terminal lifecycle.
 *
 * This is a pure derived view: it never owns event state; it just reshapes
 * what `useWebSocket` already collects so the user has a single console-style
 * pane to watch.
 */
export function ActivityLog({
  messages,
  agentActivity,
  terminalEvents,
  maxItems = 200,
}: ActivityLogProps) {
  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = [];

    // --- Primary agent: tool calls + msg lifecycle ---
    for (const m of messages) {
      if (m.role !== "assistant") continue;
      if (m.isStreaming) {
        out.push({
          id: `${m.id}:start`,
          ts: m.timestamp,
          kind: "msg-start",
          title: "Agent thinking…",
          status: "running",
        });
      } else {
        // Only emit a "done" line for messages that had tool activity, to keep noise low.
        if (m.toolCalls && m.toolCalls.length > 0) {
          out.push({
            id: `${m.id}:done`,
            ts: m.timestamp + 1,
            kind: "msg-done",
            title: "Agent turn complete",
            status: "done",
          });
        }
      }
      if (m.toolCalls) {
        m.toolCalls.forEach((tc, i) => {
          out.push({
            id: `${m.id}:tc:${i}`,
            ts: m.timestamp + i, // approximate ordering inside a turn
            kind: "tool",
            title: tc.name,
            detail: summarizeArgs(tc.arguments),
            status: m.isStreaming ? "running" : "done",
          });
        });
      }
    }

    // --- Sub-agent events (planner / specialist relays) ---
    for (const ev of agentActivity) {
      if (ev.eventType === "tool_call") {
        const data = ev.data as { name?: string; arguments?: Record<string, unknown> } | undefined;
        out.push({
          id: ev.id,
          ts: ev.timestamp,
          kind: "sub-tool",
          title: data?.name ?? "tool",
          detail: summarizeArgs(data?.arguments),
          agent: ev.agentName,
          status: "running",
        });
      } else if (ev.eventType === "text") {
        const text = typeof ev.data === "string" ? ev.data : (ev.data as { text?: string })?.text ?? "";
        if (!text) continue;
        out.push({
          id: ev.id,
          ts: ev.timestamp,
          kind: "sub-text",
          title: ev.agentName,
          detail: text.length > 200 ? text.slice(0, 197) + "…" : text,
          agent: ev.agentName,
        });
      } else if (ev.eventType === "done") {
        out.push({
          id: ev.id,
          ts: ev.timestamp,
          kind: "sub-done",
          title: `${ev.agentName} done`,
          agent: ev.agentName,
          status: "done",
        });
      }
    }

    // --- Terminal lifecycle (start/exit/error only — output streams to the Terminal tab) ---
    for (const t of terminalEvents) {
      if (t.kind === "started") {
        out.push({
          id: `${t.sessionId}:start:${t.ts}`,
          ts: t.ts,
          kind: "term-start",
          title: `terminal: ${t.command}`,
          detail: t.cwd,
          status: "running",
        });
      } else if (t.kind === "exit") {
        out.push({
          id: `${t.sessionId}:exit:${t.ts}`,
          ts: t.ts,
          kind: "term-exit",
          title: `terminal exit ${t.code ?? "?"}`,
          status: t.code === 0 ? "done" : "error",
        });
      } else if (t.kind === "error") {
        out.push({
          id: `term-err:${t.ts}`,
          ts: t.ts,
          kind: "term-error",
          title: "terminal error",
          detail: t.message,
          status: "error",
        });
      }
    }

    // Newest first, capped.
    out.sort((a, b) => b.ts - a.ts);
    return out.slice(0, maxItems);
  }, [messages, agentActivity, terminalEvents, maxItems]);

  // Auto-scroll to top (newest) only if the user is already near the top.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollTop < 24) el.scrollTop = 0;
  }, [entries.length]);

  // Quick "anything in flight?" indicator for the header.
  const liveCount = useMemo(
    () => entries.filter((e) => e.status === "running").length,
    [entries]
  );

  return (
    <section style={containerStyle}>
      <div style={headerStyle}>
        <span style={{ fontSize: 11, fontWeight: 600, color: "rgba(255,255,255,0.85)", letterSpacing: 0.4 }}>
          ACTIVITY
        </span>
        {liveCount > 0 ? (
          <span style={{ fontSize: 10, color: "#86EFAC", display: "flex", alignItems: "center", gap: 6 }}>
            <span style={pulseDot} /> {liveCount} in flight
          </span>
        ) : (
          <span style={{ fontSize: 10, color: "rgba(255,255,255,0.4)" }}>
            {entries.length === 0 ? "nothing yet" : "idle"}
          </span>
        )}
      </div>

      <div ref={scrollRef} style={listStyle}>
        {entries.length === 0 ? (
          <div style={emptyStyle}>
            Tool calls, sub-agent events and terminal lifecycle will appear here in real time.
          </div>
        ) : (
          entries.map((e) => <Row key={e.id} entry={e} />)
        )}
      </div>
    </section>
  );
}

function Row({ entry }: { entry: Entry }) {
  const accent = colorFor(entry);
  return (
    <div style={rowStyle}>
      <span style={{ ...iconStyle, color: accent }}>{iconFor(entry)}</span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
          <span style={{ color: accent, fontSize: 11.5, fontWeight: 600, fontFamily: "ui-monospace, monospace" }}>
            {entry.title}
          </span>
          {entry.agent && (
            <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 10 }}>· {entry.agent}</span>
          )}
          <span style={{ marginLeft: "auto", color: "rgba(255,255,255,0.35)", fontSize: 10 }}>
            {formatTime(entry.ts)}
          </span>
        </div>
        {entry.detail && (
          <div style={{
            color: "rgba(229,231,235,0.78)", fontSize: 11.5, marginTop: 2,
            fontFamily: "ui-monospace, monospace",
            whiteSpace: "pre-wrap", overflowWrap: "anywhere",
          }}>
            {entry.detail}
          </div>
        )}
      </div>
    </div>
  );
}

function summarizeArgs(args: Record<string, unknown> | undefined): string | undefined {
  if (!args) return undefined;
  const keys = Object.keys(args);
  if (keys.length === 0) return undefined;
  // Prefer common identifiers if present.
  const preferred = ["path", "file_path", "cmd", "command", "url", "query", "name"];
  for (const k of preferred) {
    if (k in args) {
      const v = args[k];
      if (typeof v === "string") return `${k}: ${truncate(v, 160)}`;
    }
  }
  // Fallback: show first key=value pair compactly.
  const first = keys[0];
  if (first === undefined) return undefined;
  const val = args[first];
  const valStr = typeof val === "string" ? val : JSON.stringify(val);
  return `${first}: ${truncate(valStr, 160)}`;
}

function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function iconFor(e: Entry): string {
  switch (e.kind) {
    case "tool":
    case "sub-tool":
      return "⚙";
    case "sub-text":
      return "✎";
    case "sub-done":
    case "msg-done":
      return "✓";
    case "msg-start":
      return "◌";
    case "term-start":
      return "▶";
    case "term-exit":
      return e.status === "error" ? "✗" : "■";
    case "term-error":
      return "⚠";
    default:
      return "•";
  }
}

function colorFor(e: Entry): string {
  if (e.status === "error" || e.kind === "term-error") return "#FCA5A5";
  if (e.status === "running" || e.kind === "msg-start" || e.kind === "term-start") return "#86EFAC";
  if (e.kind === "tool" || e.kind === "sub-tool") return "#C4B5FD";
  if (e.kind === "sub-done" || e.kind === "msg-done") return "rgba(229,231,235,0.7)";
  return "rgba(229,231,235,0.85)";
}

const containerStyle: React.CSSProperties = {
  display: "flex", flexDirection: "column", height: "100%",
  background: "#06060A",
};

const headerStyle: React.CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "space-between",
  padding: "6px 12px", borderBottom: "1px solid rgba(255,255,255,0.05)",
};

const listStyle: React.CSSProperties = {
  flex: 1, overflowY: "auto", padding: "4px 6px",
  display: "flex", flexDirection: "column", gap: 2,
};

const rowStyle: React.CSSProperties = {
  display: "flex", alignItems: "flex-start", gap: 8,
  padding: "5px 8px", borderRadius: 4,
  background: "rgba(255,255,255,0.015)",
};

const iconStyle: React.CSSProperties = {
  fontSize: 12, lineHeight: "16px",
  width: 14, textAlign: "center", flexShrink: 0, marginTop: 1,
};

const emptyStyle: React.CSSProperties = {
  color: "rgba(255,255,255,0.4)", fontSize: 12,
  padding: 16, textAlign: "center",
};

const pulseDot: React.CSSProperties = {
  width: 6, height: 6, borderRadius: "50%", background: "#86EFAC",
  boxShadow: "0 0 6px rgba(134,239,172,0.6)",
  animation: "pulse 1.4s ease-in-out infinite",
};
