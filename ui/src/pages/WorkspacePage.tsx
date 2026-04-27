import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentActivityEvent, ChatMessage, TerminalEvent } from "../hooks/useWebSocket";
import { MessageList } from "../components/chat/MessageList";
import { ChatInput } from "../components/chat/ChatInput";
import { ChatSidebar } from "../components/workspace/ChatSidebar";
import { FileTree } from "../components/workspace/FileTree";
import { FileEditor } from "../components/workspace/FileEditor";
import { TerminalPanel } from "../components/workspace/TerminalPanel";
import { ActivityLog } from "../components/workspace/ActivityLog";

type WorkspacePageProps = {
  messages: ChatMessage[];
  isConnected: boolean;
  sendMessage: (text: string, options?: { projectId?: string }) => void;
  activeConversationId: string | null;
  switchConversation: (id: string | null) => void;
  terminalEvents: TerminalEvent[];
  agentActivity: AgentActivityEvent[];
  wsRef: React.MutableRefObject<WebSocket | null>;
};

type RightTab = "files" | "editor";
type BottomTab = "activity" | "terminal";

const MIN_BOTTOM = 140;
const MAX_BOTTOM = 620;
const DEFAULT_BOTTOM = 280;

export default function WorkspacePage({
  messages,
  isConnected,
  sendMessage,
  activeConversationId,
  switchConversation,
  terminalEvents,
  agentActivity,
  wsRef,
}: WorkspacePageProps) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>("files");
  const [bottomTab, setBottomTab] = useState<BottomTab>("activity");
  const [bottomHeight, setBottomHeight] = useState<number>(DEFAULT_BOTTOM);
  const [treeRefreshToken, setTreeRefreshToken] = useState(0);
  const [chatRefreshToken, setChatRefreshToken] = useState(0);
  const [composerPrefill, setComposerPrefill] = useState<string>("");
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const dragStart = useRef<{ y: number; h: number } | null>(null);

  // --- Layout: resizable bottom panel (Activity / Terminal) ---
  const onDragStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    dragStart.current = { y: e.clientY, h: bottomHeight };

    const onMove = (ev: MouseEvent) => {
      if (!dragStart.current) return;
      const delta = dragStart.current.y - ev.clientY;
      const next = clamp(dragStart.current.h + delta, MIN_BOTTOM, MAX_BOTTOM);
      setBottomHeight(next);
    };
    const onUp = () => {
      dragStart.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "row-resize";
  }, [bottomHeight]);

  // --- Routing: file open → editor tab ---
  const openFile = useCallback((path: string) => {
    setSelectedPath(path);
    setRightTab("editor");
  }, []);

  const sendFileToChat = useCallback((path: string, snippet: string) => {
    const block = `Here's \`${path}\` from the bound folder:\n\n\`\`\`\n${snippet}\n\`\`\`\n\n`;
    setComposerPrefill((prev) => (prev ? prev + "\n" + block : block));
  }, []);

  const handleSend = useCallback((text: string) => {
    sendMessage(text);
    setComposerPrefill("");
  }, [sendMessage]);

  // When the agent finishes a turn, refresh the file tree (it may have written files).
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (last && last.role === "assistant" && !last.isStreaming) {
      setTreeRefreshToken((n) => n + 1);
    }
  }, [messages]);

  // Auto-flip to the Activity tab the first time a tool call happens, so the
  // user sees the running "what JARVIS is doing" feed without hunting for it.
  const seenToolCall = useRef(false);
  useEffect(() => {
    if (seenToolCall.current) return;
    const hasTool = messages.some((m) => (m.toolCalls?.length ?? 0) > 0) || agentActivity.length > 0;
    if (hasTool) {
      seenToolCall.current = true;
      setBottomTab("activity");
    }
  }, [messages, agentActivity]);

  const rightPane = useMemo(() => {
    if (rightTab === "files") {
      return (
        <FileTree
          conversationId={activeConversationId}
          selectedPath={selectedPath}
          onOpenFile={openFile}
          refreshToken={treeRefreshToken}
        />
      );
    }
    if (rightTab === "editor") {
      return (
        <FileEditor
          conversationId={activeConversationId}
          path={selectedPath}
          onSaved={() => setTreeRefreshToken((n) => n + 1)}
          onSendToChat={sendFileToChat}
          onClose={() => { setSelectedPath(null); setRightTab("files"); }}
        />
      );
    }
    return null;
  }, [rightTab, activeConversationId, selectedPath, treeRefreshToken, openFile, sendFileToChat]);

  const bottomPane = useMemo(() => {
    if (bottomTab === "activity") {
      return (
        <ActivityLog
          messages={messages}
          agentActivity={agentActivity}
          terminalEvents={terminalEvents}
        />
      );
    }
    return (
      <TerminalPanel
        conversationId={activeConversationId}
        ws={wsRef.current}
        terminalEvents={terminalEvents}
      />
    );
  }, [bottomTab, messages, agentActivity, terminalEvents, activeConversationId, wsRef]);

  const liveToolCount = useMemo(() => {
    const streamingTools = messages.filter((m) => m.isStreaming).reduce((n, m) => n + (m.toolCalls?.length ?? 0), 0);
    return streamingTools;
  }, [messages]);

  return (
    <div style={rootStyle}>
      {/* LEFT: chat list + folder bind */}
      <ChatSidebar
        activeConversationId={activeConversationId}
        onSelect={switchConversation}
        refreshToken={chatRefreshToken}
        onChanged={() => setChatRefreshToken((n) => n + 1)}
      />

      {/* CENTER: chat + resizable bottom (Activity / Terminal) */}
      <div style={centerColStyle}>
        <div style={centerHeaderStyle}>
          <span style={{ fontSize: 12, fontWeight: 600, color: "rgba(255,255,255,0.85)" }}>Chat</span>
          {!isConnected && (
            <span style={{ color: "#FCA5A5", fontSize: 11, marginLeft: 12 }}>● Disconnected</span>
          )}
          <span style={{ marginLeft: "auto", color: "rgba(255,255,255,0.4)", fontSize: 10 }}>
            Drag the bar to resize the bottom panel
          </span>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
          <MessageList messages={messages} />
        </div>
        <ChatInput
          onSend={handleSend}
          disabled={!isConnected}
          prefill={composerPrefill}
          onPrefillConsumed={() => setComposerPrefill("")}
          textareaRef={composerRef}
        />

        {/* Draggable splitter */}
        <div
          style={splitterStyle}
          onMouseDown={onDragStart}
          title="Drag to resize"
          aria-label="Resize bottom panel"
          role="separator"
        >
          <div style={splitterGrip} />
        </div>

        {/* Bottom tabbed panel: Activity / Terminal */}
        <div style={{ height: bottomHeight, flexShrink: 0, display: "flex", flexDirection: "column" }}>
          <div style={bottomTabRowStyle}>
            <BottomTabButton active={bottomTab === "activity"} onClick={() => setBottomTab("activity")}>
              Activity
              {liveToolCount > 0 && bottomTab !== "activity" && (
                <span style={badgeStyle}>{liveToolCount}</span>
              )}
            </BottomTabButton>
            <BottomTabButton active={bottomTab === "terminal"} onClick={() => setBottomTab("terminal")}>
              Terminal
            </BottomTabButton>
            <span style={{ marginLeft: "auto", padding: "4px 10px", fontSize: 10, color: "rgba(255,255,255,0.35)" }}>
              {bottomTab === "activity"
                ? "Live tool calls · sub-agents · terminal lifecycle"
                : "Run commands in the bound folder (npm, git, bun, etc.)"}
            </span>
          </div>
          <div style={{ flex: 1, minHeight: 0 }}>
            {bottomPane}
          </div>
        </div>
      </div>

      {/* RIGHT: file tree / editor (tabbed) */}
      <aside style={rightColStyle}>
        <div style={tabRowStyle}>
          <TabButton active={rightTab === "files"} onClick={() => setRightTab("files")}>Files</TabButton>
          <TabButton active={rightTab === "editor"} onClick={() => setRightTab("editor")}>
            Editor{selectedPath ? ` · ${short(selectedPath)}` : ""}
          </TabButton>
        </div>
        <div style={{ flex: 1, minHeight: 0 }}>
          {rightPane}
        </div>
      </aside>
    </div>
  );
}

function short(p: string): string {
  const parts = p.split("/");
  return parts[parts.length - 1] ?? p;
}

function clamp(n: number, lo: number, hi: number) {
  return Math.min(Math.max(n, lo), hi);
}

function TabButton({
  active, onClick, disabled, children,
}: { active: boolean; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        flex: 1,
        background: active ? "rgba(139,92,246,0.18)" : "transparent",
        border: "none",
        borderBottom: active ? "2px solid rgba(139,92,246,0.6)" : "2px solid transparent",
        color: active ? "#F5F3FF" : disabled ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.65)",
        fontSize: 12,
        fontWeight: active ? 600 : 500,
        padding: "10px 8px",
        cursor: disabled ? "not-allowed" : "pointer",
        transition: "background .2s ease, color .2s ease",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </button>
  );
}

function BottomTabButton({
  active, onClick, children,
}: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: "inline-flex", alignItems: "center", gap: 6,
        background: active ? "rgba(139,92,246,0.2)" : "transparent",
        border: "none",
        borderBottom: active ? "2px solid rgba(139,92,246,0.7)" : "2px solid transparent",
        color: active ? "#F5F3FF" : "rgba(255,255,255,0.6)",
        fontSize: 11,
        fontWeight: active ? 600 : 500,
        padding: "6px 14px",
        cursor: "pointer",
        letterSpacing: 0.4,
      }}
    >
      {children}
    </button>
  );
}

const rootStyle: React.CSSProperties = {
  display: "flex", flexDirection: "row",
  height: "100%", width: "100%",
  overflow: "hidden", background: "#07070A",
};

const centerColStyle: React.CSSProperties = {
  flex: 1, display: "flex", flexDirection: "column", minWidth: 0,
};

const centerHeaderStyle: React.CSSProperties = {
  display: "flex", alignItems: "center", padding: "10px 14px",
  borderBottom: "1px solid rgba(255,255,255,0.06)", background: "rgba(0,0,0,0.3)",
};

const rightColStyle: React.CSSProperties = {
  width: 420, flexShrink: 0,
  borderLeft: "1px solid rgba(255,255,255,0.06)",
  display: "flex", flexDirection: "column",
  background: "#08080E",
};

const tabRowStyle: React.CSSProperties = {
  display: "flex", borderBottom: "1px solid rgba(255,255,255,0.06)",
};

const bottomTabRowStyle: React.CSSProperties = {
  display: "flex", alignItems: "center",
  borderBottom: "1px solid rgba(255,255,255,0.06)",
  background: "rgba(0,0,0,0.35)",
};

const splitterStyle: React.CSSProperties = {
  height: 6, flexShrink: 0, cursor: "row-resize",
  display: "flex", alignItems: "center", justifyContent: "center",
  background: "rgba(255,255,255,0.02)",
  borderTop: "1px solid rgba(255,255,255,0.05)",
  borderBottom: "1px solid rgba(255,255,255,0.05)",
};

const splitterGrip: React.CSSProperties = {
  width: 42, height: 2, borderRadius: 1,
  background: "rgba(255,255,255,0.22)",
};

const badgeStyle: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", justifyContent: "center",
  minWidth: 16, height: 16, padding: "0 5px", fontSize: 10,
  borderRadius: 8, background: "rgba(134,239,172,0.18)",
  color: "#86EFAC", border: "1px solid rgba(134,239,172,0.35)",
};
