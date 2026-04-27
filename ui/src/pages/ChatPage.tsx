import React, { useEffect, useState } from "react";
import type { ChatMessage } from "../hooks/useWebSocket";
import type { UseVoiceReturn } from "../hooks/useVoice";
import { MessageList } from "../components/chat/MessageList";
import { ChatInput } from "../components/chat/ChatInput";
import "../styles/chat.css";

type ConversationPreview = {
  id: string;
  channel: string | null;
  started_at: number;
  last_message_at: number;
  message_count: number;
};

type ChatPageProps = {
  messages: ChatMessage[];
  isConnected: boolean;
  sendMessage: (text: string) => void;
  voice?: UseVoiceReturn;
  activeConversationId?: string | null;
  switchConversation?: (id: string | null) => void;
};

export default function ChatPage({ messages, isConnected, sendMessage, voice, activeConversationId, switchConversation }: ChatPageProps) {
  const [conversations, setConversations] = useState<ConversationPreview[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const fetchConversations = async () => {
    try {
      const res = await fetch("/api/vault/conversations");
      if (res.ok) {
        const data = await res.json();
        setConversations(Array.isArray(data) ? data : (data.conversations || []));
      }
    } catch (e) {
      console.warn("Failed to fetch conversations", e);
    }
  };

  useEffect(() => {
    fetchConversations();
  }, [messages.length, activeConversationId]); // Refresh list occasionally

  const voiceStatus = voice
    ? voice.voiceState === "speaking" || voice.ttsAudioPlaying
      ? "JARVIS is speaking..."
      : voice.voiceState === "processing"
        ? "Transcribing..."
        : voice.voiceState === "recording"
          ? "Listening..."
          : null
    : null;

  return (
    <div className="chat-page" style={{ flexDirection: "row", position: "relative" }}>
      {/* Sidebar for Conversations */}
      <div 
        style={{ 
          width: sidebarOpen ? "260px" : "0px", 
          transition: "width 0.3s ease", 
          overflow: "hidden", 
          borderRight: sidebarOpen ? "1px solid rgba(255,255,255,0.05)" : "none",
          background: "rgba(0,0,0,0.3)",
          display: "flex",
          flexDirection: "column",
          flexShrink: 0
        }}
      >
        <div style={{ padding: "16px", display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
          <span style={{ fontSize: "14px", fontWeight: 600, color: "rgba(255,255,255,0.8)" }}>Chat History</span>
          <button 
            onClick={() => switchConversation?.(null)}
            style={{ 
              background: "rgba(255,255,255,0.1)", 
              border: "none", 
              borderRadius: "4px", 
              padding: "4px 8px", 
              color: "#fff",
              cursor: "pointer",
              fontSize: "12px"
            }}
          >
            + New
          </button>
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: "8px" }}>
          {conversations.map(conv => {
            const isActive = conv.id === activeConversationId;
            const dateStr = new Date(conv.last_message_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
            return (
              <div 
                key={conv.id} 
                onClick={() => switchConversation?.(conv.id)}
                style={{
                  padding: "10px 12px",
                  marginBottom: "4px",
                  borderRadius: "8px",
                  background: isActive ? "rgba(255,255,255,0.1)" : "transparent",
                  cursor: "pointer",
                  transition: "background 0.2s ease"
                }}
              >
                <div style={{ fontSize: "13px", color: isActive ? "#fff" : "rgba(255,255,255,0.6)", marginBottom: "4px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  Session #{conv.id.substring(0, 6)}
                </div>
                <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.4)", display: "flex", justifyContent: "space-between" }}>
                  <span>{dateStr}</span>
                  <span>{conv.message_count} msgs</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      
      {/* Toggle Sidebar Button */}
      <button 
        onClick={() => setSidebarOpen(!sidebarOpen)}
        style={{
          position: "absolute",
          top: "16px",
          left: sidebarOpen ? "270px" : "16px",
          zIndex: 10,
          background: "rgba(255,255,255,0.1)",
          border: "1px solid rgba(255,255,255,0.1)",
          color: "#fff",
          borderRadius: "4px",
          padding: "4px 8px",
          cursor: "pointer",
          transition: "left 0.3s ease",
          fontSize: "12px"
        }}
      >
        {sidebarOpen ? "◀" : "▶"}
      </button>

      {/* Main Chat Area */}
      <div style={{ flex: 1, position: "relative", display: "flex", flexDirection: "column", minWidth: 0, height: "100%" }}>
      {/* Atmosphere — Three-layer living background */}
      <div className="chat-atmos">
        {/* Layer 1: Aurora gradients */}
        <div className="chat-atmos-aurora" />

        {/* Layer 2: Constellation dots + SVG connectors */}
        <div className="chat-atmos-constellation">
          <div className="chat-const-node drift" style={{ width: 3, height: 3, background: "rgba(139,92,246,0.15)", top: "12%", left: "18%", "--dur": "12s", "--delay": "0s" } as React.CSSProperties} />
          <div className="chat-const-node drift" style={{ width: 2, height: 2, background: "rgba(96,165,250,0.12)", top: "28%", left: "72%", "--dur": "15s", "--delay": "2s" } as React.CSSProperties} />
          <div className="chat-const-node drift" style={{ width: 2, height: 2, background: "rgba(52,211,153,0.10)", top: "65%", left: "35%", "--dur": "18s", "--delay": "4s" } as React.CSSProperties} />
          <div className="chat-const-node drift" style={{ width: 3, height: 3, background: "rgba(139,92,246,0.12)", top: "80%", left: "82%", "--dur": "14s", "--delay": "1s" } as React.CSSProperties} />
          <div className="chat-const-node" style={{ width: 2, height: 2, background: "rgba(96,165,250,0.08)", top: "45%", left: "55%" }} />

          <svg className="chat-const-svg">
            <line x1="18%" y1="12%" x2="72%" y2="28%" stroke="rgba(139,92,246,0.03)" strokeWidth="1" strokeDasharray="4 8" style={{ animation: "chat-flowPulse 4s linear infinite" }} />
            <line x1="35%" y1="65%" x2="82%" y2="80%" stroke="rgba(52,211,153,0.02)" strokeWidth="1" strokeDasharray="4 8" style={{ animation: "chat-flowPulse 5s linear infinite" }} />
          </svg>
        </div>

        {/* Layer 3: Data stream particles */}
        <div className="chat-stream-channel" style={{ left: "22%" }}>
          <div className="chat-stream-particle" style={{ background: "rgba(139,92,246,0.18)", "--dur": "8s", "--delay": "0s" } as React.CSSProperties} />
          <div className="chat-stream-particle" style={{ background: "rgba(139,92,246,0.12)", "--dur": "12s", "--delay": "3s" } as React.CSSProperties} />
        </div>
        <div className="chat-stream-channel" style={{ left: "68%" }}>
          <div className="chat-stream-particle" style={{ background: "rgba(96,165,250,0.14)", "--dur": "10s", "--delay": "1s" } as React.CSSProperties} />
          <div className="chat-stream-particle" style={{ background: "rgba(52,211,153,0.10)", "--dur": "14s", "--delay": "5s" } as React.CSSProperties} />
        </div>
        <div className="chat-stream-channel" style={{ left: "45%" }}>
          <div className="chat-stream-particle" style={{ background: "rgba(139,92,246,0.10)", "--dur": "11s", "--delay": "2s" } as React.CSSProperties} />
        </div>
      </div>

      {/* Connection status bar */}
      {!isConnected && (
        <div className="chat-status-bar chat-status-disconnected">
          <span className="chat-status-dot chat-status-dot-recording" />
          Disconnected from JARVIS. Reconnecting...
        </div>
      )}

      {/* Voice status bar */}
      {voiceStatus && (
        <div className="chat-status-bar chat-status-voice">
          <span className={`chat-status-dot ${voice?.voiceState === "recording" ? "chat-status-dot-recording" : "chat-status-dot-voice"}`} />
          {voiceStatus}
        </div>
      )}

      {/* Messages */}
      <MessageList messages={messages} />

      {/* Input */}
      <ChatInput
        onSend={sendMessage}
        disabled={!isConnected}
        voice={voice ? {
          voiceState: voice.voiceState,
          startRecording: voice.startRecording,
          stopRecording: voice.stopRecording,
          isMicAvailable: voice.isMicAvailable,
          isWakeWordReady: voice.isWakeWordReady,
          ttsAudioPlaying: voice.ttsAudioPlaying,
          cancelTTS: voice.cancelTTS,
        } : undefined}
      />
    </div>
    </div>
  );
}
