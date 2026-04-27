import React, { useState, useEffect } from "react";
import type { AgentActivityEvent } from "../../hooks/useWebSocket";

export type LiveAgentInfo = {
  id: string;
  role: { id: string; name: string };
  status: "active" | "idle" | "terminated";
  current_task: string | null;
  created_at: number;
  busy?: boolean;
  latest_task?: {
    id: string;
    status: string;
    task: string;
    started_at: number;
    completed_at: number | null;
  } | null;
};

export type AgentWithLive = {
  roleId: string;
  name: string;
  emoji: string;
  authority: number;
  tools: number;
  avatarBg: string;
  isPrimary?: boolean;
  live: LiveAgentInfo | null;
};

type Props = {
  agents: AgentWithLive[];
  agentActivity: AgentActivityEvent[];
  /** Called when the user submits a new authority level for a role. */
  onAuthorityChange?: (roleId: string, newLevel: number) => Promise<void> | void;
};

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatRelativeTime(ts: number): string {
  const diffMs = Date.now() - ts;
  const diffMin = Math.floor(diffMs / 60000);
  const diffHrs = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHrs / 24);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHrs < 24) return formatTime(ts);
  if (diffDays === 1) return "yesterday";
  return `${diffDays}d ago`;
}

function formatActivityText(event: AgentActivityEvent): string {
  if (event.eventType === "tool_call") {
    const name = (event.data as { name?: string })?.name ?? "unknown";
    return `called ${name}`;
  }
  if (event.eventType === "done") {
    return "completed task";
  }
  const text = (event.data as { text?: string })?.text ?? "";
  return text.length > 60 ? text.slice(0, 60) + "…" : text;
}

function getEventDotColor(event: AgentActivityEvent): string {
  if (event.eventType === "done") return "var(--emerald)";
  if (event.eventType === "tool_call") return "var(--cyan)";
  return "var(--violet)";
}

function AuthorityBar({
  authority,
  isPrimary,
  isActive,
  editable,
  onCommit,
}: {
  authority: number;
  isPrimary?: boolean;
  isActive?: boolean;
  /** Whether the badge is click-to-edit. */
  editable?: boolean;
  /** Called with the chosen level when the user confirms. */
  onCommit?: (newLevel: number) => Promise<void> | void;
}) {
  const pipClass = isPrimary ? "filled" : isActive ? "filled cyan" : "filled";

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(authority);
  const [saving, setSaving] = useState(false);

  // Sync draft with prop when not editing (server may push updates).
  useEffect(() => {
    if (!editing) setDraft(authority);
  }, [authority, editing]);

  function bump(delta: number) {
    setDraft((d) => Math.max(1, Math.min(10, d + delta)));
  }

  async function commit() {
    if (!onCommit || draft === authority) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      await onCommit(draft);
      setEditing(false);
    } catch {
      // keep editing open so the user can retry
    } finally {
      setSaving(false);
    }
  }

  function cancel() {
    setDraft(authority);
    setEditing(false);
  }

  // Display draft value while editing so the pips track changes live.
  const displayLevel = editing ? draft : authority;

  return (
    <div className="ag-authority-bar">
      {Array.from({ length: 10 }, (_, i) => (
        <div
          key={i}
          className={`ag-authority-pip ${i < displayLevel ? pipClass : "empty"}`}
        />
      ))}
      {editing ? (
        <span
          className="ag-authority-edit"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            marginLeft: 6,
            fontSize: 11,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            disabled={saving || draft <= 1}
            onClick={() => bump(-1)}
            style={authBtnStyle}
            title="Decrease"
          >−</button>
          <span
            style={{
              minWidth: 18,
              textAlign: "center",
              fontVariantNumeric: "tabular-nums",
              color: "var(--text-1, #fff)",
            }}
          >{draft}</span>
          <button
            type="button"
            disabled={saving || draft >= 10}
            onClick={() => bump(1)}
            style={authBtnStyle}
            title="Increase"
          >+</button>
          <button
            type="button"
            disabled={saving}
            onClick={commit}
            style={{ ...authBtnStyle, color: "var(--emerald, #10b981)" }}
            title="Save"
          >{saving ? "…" : "✓"}</button>
          <button
            type="button"
            disabled={saving}
            onClick={cancel}
            style={{ ...authBtnStyle, color: "var(--text-3, #888)" }}
            title="Cancel"
          >✕</button>
        </span>
      ) : (
        <span
          className="ag-authority-label"
          onClick={editable ? (e) => { e.stopPropagation(); setEditing(true); } : undefined}
          style={editable ? { cursor: "pointer" } : undefined}
          title={editable ? "Click to change authority level" : undefined}
        >
          Auth {authority}
        </span>
      )}
    </div>
  );
}

const authBtnStyle: React.CSSProperties = {
  background: "transparent",
  border: "1px solid var(--border, #333)",
  borderRadius: 4,
  width: 18,
  height: 18,
  padding: 0,
  fontSize: 11,
  lineHeight: 1,
  color: "var(--text-2, #ccc)",
  cursor: "pointer",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
};

function AgentCard({
  agent,
  onAuthorityChange,
}: {
  agent: AgentWithLive;
  onAuthorityChange?: (roleId: string, newLevel: number) => Promise<void> | void;
}) {
  const { live, isPrimary } = agent;
  const isBusy = Boolean(live?.busy);
  const isActive = isPrimary || isBusy;

  const cardClass = [
    "ag-card",
    isPrimary ? "primary-card" : isActive ? "active-card" : "",
  ]
    .filter(Boolean)
    .join(" ");

  let statusLabel: string;
  let statusClass: string;
  if (isPrimary) {
    statusLabel = "Primary";
    statusClass = "ag-status-badge primary-status";
  } else if (isBusy) {
    statusLabel = "Active";
    statusClass = "ag-status-badge active";
  } else {
    statusLabel = "Idle";
    statusClass = "ag-status-badge idle";
  }

  const currentTask = live?.current_task ?? live?.latest_task?.task ?? null;
  const sinceTs = live?.created_at ?? null;

  let timeLabel = "";
  if (isPrimary || isActive) {
    timeLabel = sinceTs ? `since ${formatTime(sinceTs)}` : "";
  } else {
    timeLabel = sinceTs ? `last: ${formatRelativeTime(sinceTs)}` : "";
  }

  return (
    <div className={cardClass}>
      <div className="ag-card-body">
        <div className={`ag-avatar ${agent.avatarBg}`}>{agent.emoji}</div>
        <div className="ag-card-info">
          <div className="ag-card-name">{agent.name}</div>
          <div className={`ag-card-task${currentTask ? "" : " no-task"}`}>
            {currentTask ?? "Waiting for tasks…"}
          </div>
        </div>
        <div className={statusClass}>
          <span className="ag-status-dot" />
          {statusLabel}
        </div>
      </div>
      <div className="ag-card-footer">
        <AuthorityBar
          authority={agent.authority}
          isPrimary={isPrimary}
          isActive={isActive && !isPrimary}
          editable={Boolean(onAuthorityChange)}
          onCommit={
            onAuthorityChange
              ? (newLevel) => onAuthorityChange(agent.roleId, newLevel)
              : undefined
          }
        />
        <div className="ag-footer-spacer" />
        <span className="ag-tools-badge">{agent.tools} tools</span>
        {timeLabel && <span className="ag-since-label">{timeLabel}</span>}
      </div>
    </div>
  );
}

export default function CommandCenterView({ agents, agentActivity, onAuthorityChange }: Props) {
  const activeAgents = agents.filter(
    (a) => a.isPrimary || a.live?.busy
  );
  const idleAgents = agents.filter(
    (a) => !a.isPrimary && !a.live?.busy
  );

  // Duplicate events for seamless scrolling loop
  const feedEvents = agentActivity.slice(0, 20);
  const loopedEvents = [...feedEvents, ...feedEvents];

  return (
    <>
      <div className="ag-view visible" style={{ flex: 1 }}>
        <main className="ag-grid-area">
          {activeAgents.length > 0 && (
            <>
              <div className="ag-section-label">Active</div>
              <div className="ag-grid">
                {activeAgents.map((agent) => (
                  <AgentCard
                    key={agent.roleId}
                    agent={agent}
                    onAuthorityChange={onAuthorityChange}
                  />
                ))}
              </div>
            </>
          )}

          {idleAgents.length > 0 && (
            <>
              <div className="ag-section-label">Idle</div>
              <div className="ag-grid">
                {idleAgents.map((agent) => (
                  <AgentCard
                    key={agent.roleId}
                    agent={agent}
                    onAuthorityChange={onAuthorityChange}
                  />
                ))}
              </div>
            </>
          )}
        </main>

        <div className="ag-activity-bar">
          <div className="ag-activity-label">Live</div>
          <div className="ag-activity-track">
            {loopedEvents.length > 0 ? (
              <div className="ag-activity-scroll">
                {loopedEvents.map((event, idx) => (
                  <div key={`${event.id}-${idx}`} className="ag-activity-event">
                    <span
                      className="ag-event-dot"
                      style={{ background: getEventDotColor(event) }}
                    />
                    <span className="ag-event-time">{formatTime(event.timestamp)}</span>
                    <span>
                      <span className="ag-event-agent">{event.agentName}</span>{" "}
                      {formatActivityText(event)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div
                style={{
                  padding: "0 16px",
                  fontSize: "11px",
                  color: "var(--text-3)",
                  fontStyle: "italic",
                }}
              >
                No recent activity
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
