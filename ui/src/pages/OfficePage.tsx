import React, { useState, useEffect, useCallback } from "react";
import { api } from "../hooks/useApi";
import type { AgentActivityEvent } from "../hooks/useWebSocket";
import CommandCenterView from "../components/office/CommandCenterView";
import OrbitalView from "../components/office/OrbitalView";
import AgentBuilderView from "../components/office/AgentBuilderView";
import type { AgentWithLive, LiveAgentInfo } from "../components/office/CommandCenterView";
import "../styles/agents.css";

/* ── Primary agent (always pinned) ── */
const PRIMARY_AGENT = {
  roleId: "personal-assistant",
  name: "Personal Assistant",
  emoji: "\u{1F916}",
  authority: 5,
  tools: 14,
  avatarBg: "ag-avatar-violet",
  isPrimary: true as const,
};

/* ── Visual hints per specialist id ── */
/* Unknown ids fall back to VISUAL_FALLBACK (below). Add new entries here if you
   want a specific emoji/color; otherwise the UI picks a deterministic default. */
const VISUAL_HINTS: Record<string, { emoji: string; avatarBg: string }> = {
  "software-engineer":    { emoji: "\u{1F468}\u200D\u{1F4BB}", avatarBg: "ag-avatar-blue"    },
  "research-analyst":     { emoji: "\u{1F52C}",                avatarBg: "ag-avatar-emerald" },
  "content-writer":       { emoji: "\u270D\uFE0F",             avatarBg: "ag-avatar-violet"  },
  "data-analyst":         { emoji: "\u{1F4CA}",                avatarBg: "ag-avatar-cyan"    },
  "system-administrator": { emoji: "\u{1F5A5}\uFE0F",          avatarBg: "ag-avatar-amber"   },
  "legal-advisor":        { emoji: "\u2696\uFE0F",             avatarBg: "ag-avatar-rose"    },
  "financial-analyst":    { emoji: "\u{1F4B0}",                avatarBg: "ag-avatar-emerald" },
  "hr-specialist":        { emoji: "\u{1F465}",                avatarBg: "ag-avatar-blue"    },
  "project-coordinator":  { emoji: "\u{1F4CB}",                avatarBg: "ag-avatar-amber"   },
  "marketing-strategist": { emoji: "\u{1F4E3}",                avatarBg: "ag-avatar-rose"    },
  "customer-support":     { emoji: "\u{1F3A7}",                avatarBg: "ag-avatar-cyan"    },
  // New experts
  "ai-automation-expert": { emoji: "\u{1F9E9}",                avatarBg: "ag-avatar-violet"  },
  "ai-ml-engineer":       { emoji: "\u{1F9E0}",                avatarBg: "ag-avatar-emerald" },
  "huggingface-expert":   { emoji: "\u{1F917}",                avatarBg: "ag-avatar-amber"   },
  "prompt-engineer":      { emoji: "\u{1F4AC}",                avatarBg: "ag-avatar-cyan"    },
  "ai-2d-to-3d-expert":   { emoji: "\u{1F9CA}",                avatarBg: "ag-avatar-blue"    },
  "github-expert":        { emoji: "\u{1F431}",                avatarBg: "ag-avatar-violet"  },
  "devops-ci-expert":     { emoji: "\u2699\uFE0F",             avatarBg: "ag-avatar-amber"   },
  "unity-expert":         { emoji: "\u{1F3AE}",                avatarBg: "ag-avatar-cyan"    },
  "unreal-expert":        { emoji: "\u{1F3AF}",                avatarBg: "ag-avatar-rose"    },
  "game-dev-generalist":  { emoji: "\u{1F579}\uFE0F",          avatarBg: "ag-avatar-emerald" },
  "3d-modelling-expert":  { emoji: "\u{1F9CD}",                avatarBg: "ag-avatar-blue"    },
  "blender-maya-expert":  { emoji: "\u{1F3A8}",                avatarBg: "ag-avatar-amber"   },
  "texturing-expert":     { emoji: "\u{1F5BC}\uFE0F",          avatarBg: "ag-avatar-rose"    },
  "animation-expert":     { emoji: "\u{1F3AC}",                avatarBg: "ag-avatar-violet"  },
  "generalist-expert":    { emoji: "\u{1F527}",                avatarBg: "ag-avatar-cyan"    },
};

const AVATAR_PALETTE = [
  "ag-avatar-violet",
  "ag-avatar-blue",
  "ag-avatar-emerald",
  "ag-avatar-cyan",
  "ag-avatar-amber",
  "ag-avatar-rose",
];

/** Deterministic hash → palette index, so unknown roles get stable colors. */
function hashToIndex(s: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % mod;
}

function visualFor(id: string): { emoji: string; avatarBg: string } {
  const hit = VISUAL_HINTS[id];
  if (hit) return hit;
  return {
    emoji: "\u{1F9D1}\u200D\u{1F4BC}", // generic worker
    avatarBg: AVATAR_PALETTE[hashToIndex(id, AVATAR_PALETTE.length)]!,
  };
}

type Props = {
  agentActivity: AgentActivityEvent[];
};

type TabId = "command" | "orbital" | "builder";
type SpecialistInfo = {
  id: string;
  name: string;
  description: string;
  authority_level: number;
  tools: string[];
};

export default function OfficePage({ agentActivity }: Props) {
  const [liveAgents, setLiveAgents] = useState<LiveAgentInfo[]>([]);
  const [specialists, setSpecialists] = useState<SpecialistInfo[]>([]);
  const [activeTab, setActiveTab] = useState<TabId>("command");
  const [search, setSearch] = useState("");
  const [spawnOpen, setSpawnOpen] = useState(false);
  const [spawning, setSpawning] = useState(false);
  const [spawnMessage, setSpawnMessage] = useState<{ text: string; type: "error" | "success" } | null>(null);
  const [selectedSpecialist, setSelectedSpecialist] = useState("software-engineer");
  const [spawnTask, setSpawnTask] = useState("");
  const [spawnContext, setSpawnContext] = useState("");

  function isAgentActive(agent: AgentWithLive): boolean {
    if (agent.isPrimary) return true;
    return Boolean(
      agent.live?.busy
      || agent.live?.status === "active"
      || agent.live?.current_task
      || agent.live?.latest_task?.status === "running"
    );
  }

  const fetchAgents = useCallback(async () => {
    try {
      const data = await api<LiveAgentInfo[]>("/api/agents");
      setLiveAgents(data);
    } catch {
      /* keep previous */
    }
  }, []);

  const fetchSpecialists = useCallback(async () => {
    try {
      const data = await api<{ specialists: SpecialistInfo[] }>("/api/agents/specialists");
      setSpecialists(data.specialists);
      if (data.specialists.length > 0) {
        setSelectedSpecialist((prev) => (
          data.specialists.some((specialist) => specialist.id === prev)
            ? prev
            : data.specialists[0]!.id
        ));
      }
    } catch {
      /* keep previous */
    }
  }, []);

  useEffect(() => {
    fetchAgents();
    fetchSpecialists();
    const interval = setInterval(fetchAgents, 5000);
    return () => clearInterval(interval);
  }, [fetchAgents, fetchSpecialists]);

  function getLive(roleId: string): LiveAgentInfo | null {
    return (
      liveAgents.find(
        (a) =>
          a.role?.id === roleId ||
          a.role?.name?.toLowerCase().replace(/\s+/g, "-") === roleId
      ) ?? null
    );
  }

  // Build combined agent list dynamically from the specialists API.
  // Primary PA is always pinned first; the rest come from whatever YAMLs the
  // daemon discovered in roles/specialists/ at startup.
  const specialistAgents: AgentWithLive[] = specialists.map((s) => {
    const vis = visualFor(s.id);
    return {
      roleId: s.id,
      name: s.name,
      emoji: vis.emoji,
      avatarBg: vis.avatarBg,
      authority: s.authority_level,
      tools: s.tools?.length ?? 0,
      live: getLive(s.id),
    };
  });

  const allAgents: AgentWithLive[] = [
    { ...PRIMARY_AGENT, live: getLive(PRIMARY_AGENT.roleId) },
    ...specialistAgents,
  ];

  // Apply search filter
  const filteredAgents = search.trim()
    ? allAgents.filter((a) =>
        a.name.toLowerCase().includes(search.toLowerCase())
      )
    : allAgents;

  // Stats
  const activeCount = allAgents.filter((agent) => isAgentActive(agent)).length;
  const totalCount = allAgents.length;

  const selectedSpecialistMeta = specialists.find((specialist) => specialist.id === selectedSpecialist) ?? null;

  /**
   * PATCH the role's authority level on the daemon, then refresh the list so
   * pips + Auth N badge reflect the new level. Surface failures via spawnMessage.
   */
  const handleAuthorityChange = useCallback(async (roleId: string, newLevel: number) => {
    try {
      await api(`/api/agents/${encodeURIComponent(roleId)}/authority`, {
        method: "PATCH",
        body: JSON.stringify({ level: newLevel }),
      });
      // Optimistic local patch — UI reflects the new level immediately.
      setSpecialists((prev) =>
        prev.map((s) => (s.id === roleId ? { ...s, authority_level: newLevel } : s))
      );
      await fetchSpecialists();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to update authority level.";
      setSpawnMessage({ text: msg, type: "error" });
      throw err; // let AuthorityBar know the save failed so it stays open
    }
  }, [fetchSpecialists]);

  const handleSpawn = async () => {
    setSpawning(true);
    setSpawnMessage(null);
    try {
      const result = await api<{ assignment?: { message?: string } | null }>("/api/agents", {
        method: "POST",
        body: JSON.stringify({
          specialist: selectedSpecialist,
          task: spawnTask.trim() || undefined,
          context: spawnContext.trim() || undefined,
        }),
      });
      setSpawnMessage({
        text: result.assignment?.message ?? "Agent spawned successfully.",
        type: "success",
      });
      setSpawnTask("");
      setSpawnContext("");
      setSpawnOpen(false);
      fetchAgents();
    } catch (err) {
      setSpawnMessage({
        text: err instanceof Error ? err.message : "Failed to spawn agent.",
        type: "error",
      });
    } finally {
      setSpawning(false);
    }
  };

  return (
    <div className="ag-page">
      {/* ── Header ── */}
      <header className="ag-header">
        <span className="ag-header-title">Agents</span>
        <span className="ag-header-count">{totalCount} agents</span>
        <div className="ag-header-spacer" />
        <div className="ag-header-search-wrap">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <circle cx="6" cy="6" r="4.5" stroke="rgba(255,255,255,0.3)" strokeWidth="1.2" />
            <path d="M9.5 9.5L12 12" stroke="rgba(255,255,255,0.3)" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
          <input
            className="ag-header-search"
            type="text"
            placeholder="Search agents…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <button className="ag-spawn-btn" onClick={() => setSpawnOpen(true)}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          Spawn Agent
        </button>
      </header>

      {/* ── Stats Bar ── */}
      <div className="ag-stats-bar">
        <div className="ag-stat-card">
          <div className="ag-stat-label">Active Agents</div>
          <div className="ag-stat-value cyan">
            {activeCount}{" "}
            <span style={{ fontSize: "13px", fontWeight: 500, color: "var(--text-3)" }}>
              of {totalCount}
            </span>
          </div>
          <div className="ag-stat-sub">
            <span className="up">+{activeCount}</span> active now
          </div>
        </div>
        <div className="ag-stat-card">
          <div className="ag-stat-label">Tasks Completed (24h)</div>
          <div className="ag-stat-value emerald">
            {agentActivity.filter((e) => e.eventType === "done").length}
          </div>
          <div className="ag-stat-sub">based on session activity</div>
        </div>
        <div className="ag-stat-card">
          <div className="ag-stat-label">Avg Response Time</div>
          <div className="ag-stat-value violet">—</div>
          <div className="ag-stat-sub">median across all agents</div>
        </div>
        <div className="ag-stat-card">
          <div className="ag-stat-label">Delegation Depth</div>
          <div className="ag-stat-value amber">{activeCount > 1 ? 2 : 1}</div>
          <div className="ag-stat-sub">active agent hierarchy</div>
        </div>
      </div>

      {/* ── Tab Bar ── */}
      <div className="ag-tab-bar">
        <button
          className={`ag-tab-btn${activeTab === "command" ? " active" : ""}`}
          onClick={() => setActiveTab("command")}
        >
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
            <rect x="1" y="1" width="4.5" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
            <rect x="7.5" y="1" width="4.5" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
            <rect x="1" y="7.5" width="4.5" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
            <rect x="7.5" y="7.5" width="4.5" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
          </svg>
          Command Center
          <span className="ag-tab-badge">{totalCount}</span>
        </button>
        <button
          className={`ag-tab-btn${activeTab === "orbital" ? " active" : ""}`}
          onClick={() => setActiveTab("orbital")}
        >
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
            <circle cx="6.5" cy="6.5" r="5.5" stroke="currentColor" strokeWidth="1.3" />
            <circle cx="6.5" cy="6.5" r="2.5" stroke="currentColor" strokeWidth="1.3" />
            <circle cx="6.5" cy="6.5" r="1" fill="currentColor" />
          </svg>
          Orbital View
          <span className="ag-tab-badge">{activeCount} active</span>
        </button>
        <button
          className={`ag-tab-btn${activeTab === "builder" ? " active" : ""}`}
          onClick={() => setActiveTab("builder")}
        >
          <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
            <rect x="1.2" y="2" width="3" height="3" rx="0.8" stroke="currentColor" strokeWidth="1.2" />
            <rect x="8.8" y="2" width="3" height="3" rx="0.8" stroke="currentColor" strokeWidth="1.2" />
            <rect x="5" y="8" width="3" height="3" rx="0.8" stroke="currentColor" strokeWidth="1.2" />
            <path d="M4.2 3.5h4.6M6.5 5v3" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
          </svg>
          Agent Builder
          <span className="ag-tab-badge">beta</span>
        </button>
      </div>

      {/* ── Tab Views ── */}
      {activeTab === "command" && (
        <CommandCenterView
          agents={filteredAgents}
          agentActivity={agentActivity}
          onAuthorityChange={handleAuthorityChange}
        />
      )}
      {activeTab === "orbital" && (
        <OrbitalView
          agents={filteredAgents}
          agentActivity={agentActivity}
        />
      )}
      {activeTab === "builder" && <AgentBuilderView specialists={specialists} />}

      {spawnMessage && (
        <div
          style={{
            position: "fixed",
            right: "24px",
            top: "24px",
            zIndex: 40,
            maxWidth: "360px",
            padding: "10px 12px",
            borderRadius: "10px",
            border: `1px solid ${spawnMessage.type === "error" ? "rgba(248,113,113,0.28)" : "rgba(52,211,153,0.28)"}`,
            background: spawnMessage.type === "error" ? "rgba(248,113,113,0.10)" : "rgba(52,211,153,0.10)",
            color: spawnMessage.type === "error" ? "var(--rose)" : "var(--emerald)",
            fontSize: "12px",
          }}
        >
          {spawnMessage.text}
        </div>
      )}

      {spawnOpen && (
        <div
          onClick={() => !spawning && setSpawnOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(3,6,12,0.72)",
            backdropFilter: "blur(8px)",
            zIndex: 50,
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "center",
            padding: "20px",
            overflowY: "auto",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(560px, 100%)",
              marginTop: "40px",
              marginBottom: "40px",
              background: "rgba(9,13,22,0.98)",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: "18px",
              padding: "20px",
              boxShadow: "0 24px 80px rgba(0,0,0,0.4)",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", alignItems: "flex-start" }}>
              <div>
                <div style={{ color: "var(--text-1)", fontSize: "16px", fontWeight: 600 }}>Spawn Agent</div>
                <div style={{ color: "var(--text-3)", fontSize: "12px", marginTop: "6px", lineHeight: 1.6 }}>
                  Create a persistent specialist and optionally assign a task immediately.
                </div>
              </div>
              <button
                onClick={() => setSpawnOpen(false)}
                disabled={spawning}
                style={modalDismissButtonStyle}
              >
                ×
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "14px", marginTop: "18px" }}>
              <div style={fieldLabelStyle}>
                Specialist
                <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                  {specialists.map((specialist) => (
                    <button
                      key={specialist.id}
                      type="button"
                      onClick={() => setSelectedSpecialist(specialist.id)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "10px",
                        padding: "10px 12px",
                        borderRadius: "10px",
                        border: selectedSpecialist === specialist.id
                          ? "1px solid rgba(34,211,238,0.4)"
                          : "1px solid rgba(255,255,255,0.08)",
                        background: selectedSpecialist === specialist.id
                          ? "rgba(34,211,238,0.1)"
                          : "rgba(255,255,255,0.03)",
                        color: "var(--text-1)",
                        cursor: "pointer",
                        textAlign: "left",
                        fontSize: "13px",
                        fontWeight: selectedSpecialist === specialist.id ? 600 : 400,
                      }}
                    >
                      {specialist.name}
                    </button>
                  ))}
                </div>
              </div>

              {selectedSpecialistMeta && (
                <div style={{ color: "var(--text-3)", fontSize: "11px", lineHeight: 1.5, marginTop: "-6px" }}>
                  {selectedSpecialistMeta.description}
                  {" · "}Auth {selectedSpecialistMeta.authority_level} · {selectedSpecialistMeta.tools.length} tools
                </div>
              )}

              <label style={fieldLabelStyle}>
                Task
                <textarea
                  value={spawnTask}
                  onChange={(e) => setSpawnTask(e.target.value)}
                  rows={2}
                  placeholder="Optional. Leave blank to spawn the agent in idle mode."
                  style={{ ...fieldStyle, resize: "vertical", minHeight: "60px" }}
                />
              </label>

              <label style={fieldLabelStyle}>
                Context
                <textarea
                  value={spawnContext}
                  onChange={(e) => setSpawnContext(e.target.value)}
                  rows={2}
                  placeholder="Optional background context for the task."
                  style={{ ...fieldStyle, resize: "vertical", minHeight: "48px" }}
                />
              </label>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "18px" }}>
              <button onClick={() => setSpawnOpen(false)} disabled={spawning} style={modalSecondaryButtonStyle}>
                Cancel
              </button>
              <button onClick={handleSpawn} disabled={spawning || !selectedSpecialistMeta} style={modalPrimaryButtonStyle}>
                {spawning ? "Spawning..." : spawnTask.trim() ? "Spawn And Assign" : "Spawn Agent"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const fieldLabelStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "8px",
  color: "var(--text-2)",
  fontSize: "12px",
  fontWeight: 600,
};

const fieldStyle: React.CSSProperties = {
  width: "100%",
  background: "rgba(255,255,255,0.03)",
  border: "1px solid rgba(255,255,255,0.08)",
  borderRadius: "10px",
  color: "var(--text-1)",
  colorScheme: "dark",
  fontSize: "13px",
  padding: "12px 14px",
  outline: "none",
};

const metaCardStyle: React.CSSProperties = {
  border: "1px solid rgba(255,255,255,0.08)",
  borderRadius: "12px",
  background: "rgba(255,255,255,0.025)",
  padding: "12px 14px",
};

const modalPrimaryButtonStyle: React.CSSProperties = {
  border: "1px solid rgba(34,211,238,0.24)",
  background: "rgba(34,211,238,0.14)",
  color: "var(--cyan)",
  borderRadius: "10px",
  padding: "10px 14px",
  fontSize: "12px",
  fontWeight: 600,
  cursor: "pointer",
};

const modalSecondaryButtonStyle: React.CSSProperties = {
  border: "1px solid rgba(255,255,255,0.08)",
  background: "transparent",
  color: "var(--text-2)",
  borderRadius: "10px",
  padding: "10px 14px",
  fontSize: "12px",
  fontWeight: 500,
  cursor: "pointer",
};

const modalDismissButtonStyle: React.CSSProperties = {
  width: "32px",
  height: "32px",
  borderRadius: "999px",
  border: "1px solid rgba(255,255,255,0.12)",
  background: "rgba(255,255,255,0.06)",
  color: "var(--text-1)",
  fontSize: "18px",
  lineHeight: 1,
  cursor: "pointer",
  flexShrink: 0,
};
