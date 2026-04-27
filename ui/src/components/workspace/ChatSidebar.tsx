import React, { useCallback, useEffect, useState } from "react";
import { api } from "../../hooks/useApi";

export type Conversation = {
  id: string;
  channel: string | null;
  started_at: number;
  last_message_at: number;
  message_count: number;
  metadata: Record<string, unknown> | null;
};

type ChatSidebarProps = {
  activeConversationId: string | null;
  onSelect: (id: string | null) => void;
  /** Called after a conversation's metadata changes (title/project_dir). */
  onChanged?: (conv: Conversation) => void;
  /** Called when the user asks to "bind a new folder" for the active chat. */
  refreshToken?: number;
};

function displayTitle(c: Conversation): string {
  const meta = (c.metadata ?? {}) as Record<string, unknown>;
  const t = typeof meta.title === "string" ? meta.title.trim() : "";
  if (t) return t;
  return `Session #${c.id.slice(0, 6)}`;
}

function displayDir(c: Conversation): string | null {
  const meta = (c.metadata ?? {}) as Record<string, unknown>;
  const d = typeof meta.project_dir === "string" ? meta.project_dir.trim() : "";
  return d || null;
}

export function ChatSidebar({ activeConversationId, onSelect, onChanged, refreshToken }: ChatSidebarProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [bindingId, setBindingId] = useState<string | null>(null);
  const [bindDraft, setBindDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<Conversation[]>(`/api/vault/conversations?limit=50`);
      setConversations(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load conversations");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void fetchList(); }, [fetchList, refreshToken, activeConversationId]);

  const patchConv = useCallback(async (id: string, patch: Record<string, unknown>) => {
    const updated = await api<Conversation>(`/api/vault/conversations/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    setConversations((prev) => prev.map((c) => (c.id === id ? updated : c)));
    onChanged?.(updated);
  }, [onChanged]);

  const startRename = (c: Conversation) => {
    setRenamingId(c.id);
    setRenameDraft(displayTitle(c));
    setBindingId(null);
  };

  const commitRename = async () => {
    if (!renamingId) return;
    const t = renameDraft.trim();
    try {
      await patchConv(renamingId, { title: t || null });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Rename failed");
    } finally {
      setRenamingId(null);
    }
  };

  const startBind = (c: Conversation) => {
    setBindingId(c.id);
    setBindDraft(displayDir(c) ?? "");
    setRenamingId(null);
  };

  const commitBind = async () => {
    if (!bindingId) return;
    const d = bindDraft.trim();
    try {
      await patchConv(bindingId, { project_dir: d || null });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Bind failed");
    } finally {
      setBindingId(null);
    }
  };

  return (
    <aside
      style={{
        width: 260,
        flexShrink: 0,
        display: "flex",
        flexDirection: "column",
        borderRight: "1px solid rgba(255,255,255,0.06)",
        background: "rgba(0,0,0,0.35)",
        height: "100%",
      }}
    >
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "14px 14px 10px", borderBottom: "1px solid rgba(255,255,255,0.05)",
      }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: "rgba(255,255,255,0.88)", letterSpacing: 0.4 }}>
          WORKSPACES
        </span>
        <button
          onClick={() => onSelect(null)}
          title="Start a new chat"
          style={{
            background: "rgba(139,92,246,0.18)",
            border: "1px solid rgba(139,92,246,0.3)",
            color: "#E9D5FF",
            borderRadius: 6,
            padding: "3px 8px",
            cursor: "pointer",
            fontSize: 11,
          }}
        >
          + New
        </button>
      </div>

      {error && (
        <div style={{ padding: "8px 12px", color: "#FCA5A5", fontSize: 11, background: "rgba(248,113,113,0.08)" }}>
          {error}
        </div>
      )}

      <div style={{ flex: 1, overflowY: "auto", padding: 8 }}>
        {loading && conversations.length === 0 && (
          <div style={{ padding: 12, color: "rgba(255,255,255,0.4)", fontSize: 12 }}>Loading…</div>
        )}
        {conversations.map((c) => {
          const active = c.id === activeConversationId;
          const title = displayTitle(c);
          const dir = displayDir(c);
          const isRenaming = renamingId === c.id;
          const isBinding = bindingId === c.id;
          return (
            <div
              key={c.id}
              onClick={() => !isRenaming && !isBinding && onSelect(c.id)}
              style={{
                padding: "10px 10px",
                marginBottom: 4,
                borderRadius: 8,
                cursor: isRenaming || isBinding ? "default" : "pointer",
                background: active ? "rgba(139,92,246,0.14)" : "transparent",
                border: active ? "1px solid rgba(139,92,246,0.3)" : "1px solid transparent",
                transition: "background .15s ease, border .15s ease",
              }}
            >
              {isRenaming ? (
                <input
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitRename();
                    if (e.key === "Escape") setRenamingId(null);
                  }}
                  style={{
                    width: "100%", background: "rgba(0,0,0,0.45)", border: "1px solid rgba(139,92,246,0.4)",
                    color: "#fff", borderRadius: 4, padding: "4px 6px", fontSize: 12, outline: "none",
                  }}
                />
              ) : (
                <div style={{
                  fontSize: 13,
                  color: active ? "#F5F3FF" : "rgba(255,255,255,0.78)",
                  marginBottom: 2,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  fontWeight: active ? 600 : 500,
                }} title={title}>
                  {title}
                </div>
              )}

              {isBinding ? (
                <input
                  autoFocus
                  placeholder="/path/to/project (leave empty to unbind)"
                  value={bindDraft}
                  onChange={(e) => setBindDraft(e.target.value)}
                  onBlur={commitBind}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitBind();
                    if (e.key === "Escape") setBindingId(null);
                  }}
                  style={{
                    width: "100%", background: "rgba(0,0,0,0.45)", border: "1px solid rgba(96,165,250,0.4)",
                    color: "#fff", borderRadius: 4, padding: "4px 6px", fontSize: 11, outline: "none",
                    marginTop: 4,
                  }}
                />
              ) : (
                <div style={{
                  fontSize: 10.5,
                  color: dir ? "rgba(96,165,250,0.9)" : "rgba(255,255,255,0.35)",
                  fontFamily: dir ? "ui-monospace, monospace" : "inherit",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }} title={dir ?? "No folder bound"}>
                  {dir ? `📁 ${dir}` : "No folder bound"}
                </div>
              )}

              <div style={{
                display: "flex", justifyContent: "space-between", alignItems: "center",
                marginTop: 6, fontSize: 10, color: "rgba(255,255,255,0.35)",
              }}>
                <span>{new Date(c.last_message_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                <span>{c.message_count} msgs</span>
              </div>

              {active && !isRenaming && !isBinding && (
                <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                  <button
                    onClick={(e) => { e.stopPropagation(); startRename(c); }}
                    style={actionBtnStyle}
                    title="Rename this chat"
                  >
                    ✎ Rename
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); startBind(c); }}
                    style={actionBtnStyle}
                    title="Bind a project folder"
                  >
                    📁 Folder
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {!loading && conversations.length === 0 && (
          <div style={{ padding: 12, color: "rgba(255,255,255,0.4)", fontSize: 12 }}>No chats yet.</div>
        )}
      </div>
    </aside>
  );
}

const actionBtnStyle: React.CSSProperties = {
  flex: 1,
  background: "rgba(255,255,255,0.05)",
  border: "1px solid rgba(255,255,255,0.08)",
  color: "rgba(255,255,255,0.75)",
  borderRadius: 5,
  padding: "3px 6px",
  cursor: "pointer",
  fontSize: 10.5,
};
