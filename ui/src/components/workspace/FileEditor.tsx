import React, { useCallback, useEffect, useState } from "react";
import { api } from "../../hooks/useApi";

type FileResp = { content: string; bytes: number; path: string; language: string };

type FileEditorProps = {
  conversationId: string | null;
  path: string | null;
  /** Called after a successful save so the parent can refresh the tree, etc. */
  onSaved?: (path: string) => void;
  /** "Send file to chat" — appends a quoted reference to the chat composer. */
  onSendToChat?: (path: string, snippet: string) => void;
  onClose?: () => void;
};

export function FileEditor({ conversationId, path, onSaved, onSendToChat, onClose }: FileEditorProps) {
  const [text, setText] = useState<string>("");
  const [originalText, setOriginalText] = useState<string>("");
  const [language, setLanguage] = useState<string>("plaintext");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const dirty = text !== originalText;

  const load = useCallback(async () => {
    if (!conversationId || !path) return;
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const data = await api<FileResp>(`/api/workspace/file?conversationId=${encodeURIComponent(conversationId)}&path=${encodeURIComponent(path)}`);
      setText(data.content);
      setOriginalText(data.content);
      setLanguage(data.language);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load file");
      setText(""); setOriginalText("");
    } finally {
      setLoading(false);
    }
  }, [conversationId, path]);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!conversationId || !path) return;
    setSaving(true);
    setError(null);
    setInfo(null);
    try {
      await api(`/api/workspace/file?conversationId=${encodeURIComponent(conversationId)}&path=${encodeURIComponent(path)}`, {
        method: "PUT",
        body: JSON.stringify({ content: text }),
      });
      setOriginalText(text);
      setInfo("Saved");
      onSaved?.(path);
      setTimeout(() => setInfo(null), 1500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const sendToChat = () => {
    if (!path) return;
    // Truncate huge files when injecting as a chat reference.
    const snippetLimit = 4000;
    const snippet = text.length > snippetLimit
      ? text.slice(0, snippetLimit) + `\n... [${text.length - snippetLimit} more chars truncated]`
      : text;
    onSendToChat?.(path, snippet);
    setInfo("Inserted reference into chat composer");
    setTimeout(() => setInfo(null), 2000);
  };

  // Cmd/Ctrl + S to save
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        if (path && conversationId) {
          e.preventDefault();
          if (dirty && !saving) void save();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!path) {
    return (
      <div style={emptyStyle}>
        <div style={{ fontSize: 32, opacity: 0.5, marginBottom: 10 }}>📝</div>
        <div style={{ fontSize: 14, color: "#E9D5FF", marginBottom: 6, fontWeight: 600 }}>
          No file open
        </div>
        <div style={{ fontSize: 12, lineHeight: 1.55, maxWidth: 280, color: "rgba(255,255,255,0.65)" }}>
          Click <b style={{ color: "#F5F3FF" }}>Files</b> above, drill into a folder
          (e.g. <code style={codeStyle}>Assets / Scripts</code>), then <b>click any file</b> —
          this Editor will open it.
        </div>
        <div style={{ fontSize: 11, lineHeight: 1.55, maxWidth: 280, color: "rgba(255,255,255,0.45)", marginTop: 12 }}>
          Once open: <b>Cmd/Ctrl-S</b> to save · <b>Send to chat</b> to drop a snippet
          into the composer.
        </div>
      </div>
    );
  }
  if (!conversationId) {
    return <div style={emptyStyle}>Pick a chat first.</div>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: "#0B0B12" }}>
      <div style={headerStyle}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
          <span style={{ fontSize: 11, color: "rgba(255,255,255,0.45)" }}>{language}</span>
          <span style={{
            fontSize: 12, color: "#E9D5FF",
            overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
            fontFamily: "ui-monospace, monospace",
          }} title={path}>
            {path}{dirty ? " ●" : ""}
          </span>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button onClick={sendToChat} style={smBtn} title="Insert this file into the chat composer">↗ Send to chat</button>
          <button onClick={() => void save()} disabled={!dirty || saving} style={{ ...smBtn, ...(dirty ? smBtnPrimary : {}) }}>
            {saving ? "Saving…" : "Save"}
          </button>
          {onClose && <button onClick={onClose} style={smBtn} title="Close editor">✕</button>}
        </div>
      </div>

      {(error || info) && (
        <div style={{
          padding: "4px 12px", fontSize: 11,
          color: error ? "#FCA5A5" : "#86EFAC",
          background: error ? "rgba(248,113,113,0.08)" : "rgba(134,239,172,0.08)",
        }}>
          {error ?? info}
        </div>
      )}

      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        disabled={loading}
        style={{
          flex: 1,
          width: "100%",
          background: "#0B0B12",
          color: "#E5E7EB",
          fontFamily: "ui-monospace, SF Mono, Menlo, monospace",
          fontSize: 12.5,
          lineHeight: 1.5,
          padding: 12,
          border: "none",
          resize: "none",
          outline: "none",
          tabSize: 2,
        }}
        placeholder={loading ? "Loading…" : ""}
      />
    </div>
  );
}

const headerStyle: React.CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "space-between",
  padding: "8px 12px",
  borderBottom: "1px solid rgba(255,255,255,0.06)",
  background: "rgba(0,0,0,0.4)",
  gap: 12,
};

const smBtn: React.CSSProperties = {
  background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)",
  color: "rgba(255,255,255,0.78)", borderRadius: 5, cursor: "pointer",
  fontSize: 11, padding: "3px 8px",
};

const smBtnPrimary: React.CSSProperties = {
  background: "rgba(139,92,246,0.22)",
  borderColor: "rgba(139,92,246,0.4)",
  color: "#F5F3FF",
};

const emptyStyle: React.CSSProperties = {
  display: "flex", flexDirection: "column",
  height: "100%", alignItems: "center", justifyContent: "center",
  color: "rgba(255,255,255,0.5)", fontSize: 12, textAlign: "center",
  padding: 20,
};

const codeStyle: React.CSSProperties = {
  fontFamily: "ui-monospace, monospace",
  background: "rgba(139,92,246,0.12)",
  border: "1px solid rgba(139,92,246,0.25)",
  borderRadius: 4,
  padding: "1px 5px",
  color: "#E9D5FF",
};
