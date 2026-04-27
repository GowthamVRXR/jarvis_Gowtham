import React, { useCallback, useEffect, useState } from "react";
import { api } from "../../hooks/useApi";

export type TreeNode = {
  name: string;
  path: string;
  type: "file" | "dir";
  size?: number;
  children?: TreeNode[];
};

type TreeResponse = { root: string; tree: TreeNode };

type FileTreeProps = {
  conversationId: string | null;
  selectedPath: string | null;
  onOpenFile: (path: string) => void;
  /** External version bump → force re-fetch (e.g. after the agent writes a file). */
  refreshToken?: number;
};

export function FileTree({ conversationId, selectedPath, onOpenFile, refreshToken }: FileTreeProps) {
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [root, setRoot] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set([""]));

  const load = useCallback(async () => {
    if (!conversationId) {
      setTree(null); setRoot(null); setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await api<TreeResponse>(`/api/workspace/tree?conversationId=${encodeURIComponent(conversationId)}`);
      setTree(data.tree);
      setRoot(data.root);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load tree");
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => { void load(); }, [load, refreshToken]);

  const toggle = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  };

  if (!conversationId) {
    return <Empty>Select or create a chat to start.</Empty>;
  }
  if (error) {
    return <Empty error>{error}</Empty>;
  }
  if (loading && !tree) {
    return <Empty>Loading tree…</Empty>;
  }
  if (!tree) {
    return (
      <Empty>
        No folder bound to this chat. Click <b>📁 Folder</b> in the sidebar.
      </Empty>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
      <div style={headerStyle}>
        <span style={{ fontSize: 11, fontWeight: 600, color: "rgba(255,255,255,0.85)", letterSpacing: 0.4 }}>FILES</span>
        <button onClick={() => void load()} style={iconBtnStyle} title="Refresh">↻</button>
      </div>
      <div style={pathStyle} title={root ?? ""}>{root}</div>
      <div style={hintStyle}>
        Click a folder to expand · <b style={{ color: "#E9D5FF" }}>click a file to open it in the Editor</b>
      </div>
      <div style={{ flex: 1, overflowY: "auto", padding: "4px 2px" }}>
        <Node node={tree} depth={0} expanded={expanded} onToggle={toggle} onOpen={onOpenFile} selectedPath={selectedPath} isRoot />
      </div>
    </div>
  );
}

function Empty({ children, error }: { children: React.ReactNode; error?: boolean }) {
  return (
    <div style={{
      display: "flex", flexDirection: "column", height: "100%",
      alignItems: "center", justifyContent: "center", padding: 20, textAlign: "center",
      color: error ? "#FCA5A5" : "rgba(255,255,255,0.5)", fontSize: 12,
    }}>
      {children}
    </div>
  );
}

function Node({
  node, depth, expanded, onToggle, onOpen, selectedPath, isRoot,
}: {
  node: TreeNode;
  depth: number;
  expanded: Set<string>;
  onToggle: (path: string) => void;
  onOpen: (path: string) => void;
  selectedPath: string | null;
  isRoot?: boolean;
}) {
  const isDir = node.type === "dir";
  const isOpen = expanded.has(node.path) || isRoot;
  const isSelected = !isDir && node.path === selectedPath;
  const indent = depth * 12 + 6;

  return (
    <>
      <div
        onClick={() => isDir ? onToggle(node.path) : onOpen(node.path)}
        style={{
          display: "flex", alignItems: "center", padding: "3px 8px", paddingLeft: indent,
          cursor: "pointer",
          borderRadius: 4,
          background: isSelected ? "rgba(139,92,246,0.18)" : "transparent",
          color: isSelected ? "#F5F3FF" : "rgba(255,255,255,0.78)",
          fontSize: 12,
          userSelect: "none",
        }}
      >
        <span style={{
          width: 12, display: "inline-block", color: "rgba(255,255,255,0.4)",
          fontSize: 10, marginRight: 4,
        }}>
          {isDir ? (isOpen ? "▾" : "▸") : ""}
        </span>
        <span style={{ marginRight: 6 }}>{isDir ? "📁" : fileEmoji(node.name)}</span>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {isRoot ? (node.name || "/") : node.name}
        </span>
      </div>
      {isDir && isOpen && node.children && node.children.map((child) => (
        <Node
          key={child.path}
          node={child}
          depth={depth + 1}
          expanded={expanded}
          onToggle={onToggle}
          onOpen={onOpen}
          selectedPath={selectedPath}
        />
      ))}
    </>
  );
}

function fileEmoji(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "📝";
  if (lower.endsWith(".json") || lower.endsWith(".yaml") || lower.endsWith(".yml") || lower.endsWith(".toml")) return "⚙";
  if (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".gif") || lower.endsWith(".svg") || lower.endsWith(".webp")) return "🖼";
  if (lower === "dockerfile" || lower.endsWith(".dockerfile")) return "🐋";
  if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh") || lower.endsWith(".ps1")) return "💻";
  if (lower.endsWith(".env") || lower.startsWith(".env")) return "🔒";
  return "📄";
}

const headerStyle: React.CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "space-between",
  padding: "10px 12px 6px", borderBottom: "1px solid rgba(255,255,255,0.05)",
};

const pathStyle: React.CSSProperties = {
  padding: "4px 12px 8px", fontSize: 10, color: "rgba(96,165,250,0.7)",
  fontFamily: "ui-monospace, monospace", overflow: "hidden",
  textOverflow: "ellipsis", whiteSpace: "nowrap",
};

const hintStyle: React.CSSProperties = {
  padding: "6px 12px 8px", fontSize: 10.5,
  color: "rgba(255,255,255,0.5)",
  borderBottom: "1px solid rgba(255,255,255,0.05)",
  background: "rgba(139,92,246,0.05)",
  lineHeight: 1.4,
};

const iconBtnStyle: React.CSSProperties = {
  background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.08)",
  color: "rgba(255,255,255,0.7)", borderRadius: 4, cursor: "pointer",
  fontSize: 11, padding: "2px 6px",
};
