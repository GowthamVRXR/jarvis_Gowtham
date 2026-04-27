import React, { useState, useCallback } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import type { Components } from "react-markdown";
import { DocumentCard } from "./DocumentCard";

type Props = {
  content: string;
};

const DOC_MARKER_RE = /<!-- jarvis:document id="([^"]+)" title="([^"]+)" format="([^"]+)" size="([^"]+)" -->/g;
const PLAN_MARKER_RE = /<!-- jarvis:plan handle="([^"]+)" steps="(\d+)" auto="([01])" data="([^"]+)" -->/g;

type PlanStep = { id: number; title: string; tool: string; arguments?: Record<string, unknown>; why?: string };
type PlanData = { handle?: string; goal: string; reasoning?: string; steps: PlanStep[]; auto_execute?: boolean };

function decodePlan(b64: string): PlanData | null {
  try {
    const json = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('utf-8');
    return JSON.parse(json) as PlanData;
  } catch {
    return null;
  }
}

function PlanCard({ handle, auto, data }: { handle: string; auto: boolean; data: string }) {
  const plan = decodePlan(data);
  if (!plan) return null;

  return (
    <div
      style={{
        margin: '10px 0',
        padding: '14px 16px',
        borderRadius: 12,
        border: '1px solid rgba(109, 100, 246, 0.35)',
        background: 'rgba(109, 100, 246, 0.08)',
        backdropFilter: 'blur(6px)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <span style={{ fontSize: 12, letterSpacing: 1, color: '#b0abfa', fontWeight: 700 }}>
          JARVIS PLAN
        </span>
        <span
          style={{
            fontSize: 10,
            padding: '2px 8px',
            borderRadius: 999,
            background: auto ? 'rgba(43, 203, 186, 0.2)' : 'rgba(255, 200, 80, 0.2)',
            color: auto ? '#5bd8bd' : '#ffd480',
          }}
        >
          {auto ? 'AUTO-EXECUTE' : 'AWAITING APPROVAL'}
        </span>
        <span style={{ fontSize: 10, color: '#888', marginLeft: 'auto' }}>#{handle}</span>
      </div>
      <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 4, color: '#fff' }}>{plan.goal}</div>
      {plan.reasoning && (
        <div style={{ fontSize: 13, color: '#b8b8c8', marginBottom: 10 }}>{plan.reasoning}</div>
      )}
      <ol style={{ margin: 0, paddingLeft: 20 }}>
        {plan.steps.map((s) => (
          <li key={s.id} style={{ marginBottom: 6, fontSize: 13 }}>
            <span style={{ color: '#e2e2ec', fontWeight: 500 }}>{s.title}</span>{' '}
            <code
              style={{
                fontSize: 11,
                background: 'rgba(255,255,255,0.08)',
                padding: '1px 6px',
                borderRadius: 4,
                color: '#8ce1ca',
              }}
            >
              {s.tool}
            </code>
            {s.why && (
              <div style={{ fontSize: 11, color: '#8a8a9a', marginTop: 2 }}>{s.why}</div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [text]);

  return (
    <button
      onClick={handleCopy}
      style={{
        position: "absolute",
        top: "8px",
        right: "8px",
        padding: "3px 8px",
        fontSize: "10px",
        fontFamily: "'JetBrains Mono', monospace",
        background: copied ? "rgba(52, 211, 153, 0.15)" : "rgba(255,255,255,0.06)",
        border: `1px solid ${copied ? "rgba(52, 211, 153, 0.3)" : "rgba(255,255,255,0.08)"}`,
        borderRadius: "4px",
        color: copied ? "var(--j-success)" : "var(--j-text-dim)",
        cursor: "pointer",
        transition: "all 150ms",
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

const components: Components = {
  code({ className, children, ...props }) {
    const match = /language-(\w+)/.exec(className || "");
    const isBlock = match || (typeof children === "string" && children.includes("\n"));

    if (isBlock) {
      const text = String(children).replace(/\n$/, "");
      return (
        <div style={{ position: "relative" }}>
          {match && (
            <span
              style={{
                position: "absolute",
                top: "8px",
                left: "12px",
                fontSize: "10px",
                fontFamily: "'JetBrains Mono', monospace",
                color: "var(--j-text-muted)",
                letterSpacing: "0.04em",
              }}
            >
              {match[1]}
            </span>
          )}
          <CopyButton text={text} />
          <pre
            style={{
              background: "rgba(0, 0, 0, 0.35)",
              border: "1px solid var(--j-border)",
              borderRadius: "12px",
              padding: match ? "28px 14px 14px" : "14px",
              overflowX: "auto",
              fontSize: "12px",
              lineHeight: "1.65",
            }}
          >
            <code className={className} {...props}>
              {children}
            </code>
          </pre>
        </div>
      );
    }

    // Inline code — violet styling (CSS overrides in chat.css handle .chat-page context)
    return (
      <code
        style={{
          background: "rgba(139, 92, 246, 0.08)",
          border: "1px solid rgba(139, 92, 246, 0.10)",
          borderRadius: "5px",
          padding: "2px 7px",
          fontSize: "0.85em",
          fontFamily: "'JetBrains Mono', monospace",
          color: "var(--j-accent2)",
        }}
        {...props}
      >
        {children}
      </code>
    );
  },

  a({ href, children, ...props }) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        style={{
          color: "var(--j-accent2)",
          textDecoration: "none",
          borderBottom: "1px solid rgba(139,92,246,0.3)",
          transition: "border-color 150ms",
        }}
        {...props}
      >
        {children}
      </a>
    );
  },

  table({ children, ...props }) {
    return (
      <div style={{ overflowX: "auto", margin: "12px 0" }}>
        <table
          style={{
            borderCollapse: "collapse",
            width: "100%",
            fontSize: "12px",
            border: "1px solid var(--j-border)",
            borderRadius: "8px",
            overflow: "hidden",
          }}
          {...props}
        >
          {children}
        </table>
      </div>
    );
  },

  th({ children, ...props }) {
    return (
      <th
        style={{
          background: "rgba(139, 92, 246, 0.04)",
          borderBottom: "1px solid var(--j-border-bright)",
          padding: "8px 12px",
          textAlign: "left",
          fontSize: "10px",
          fontWeight: 600,
          color: "var(--j-text-dim)",
          letterSpacing: "0.04em",
          textTransform: "uppercase",
        }}
        {...props}
      >
        {children}
      </th>
    );
  },

  td({ children, ...props }) {
    return (
      <td
        style={{
          borderBottom: "1px solid var(--j-border)",
          padding: "7px 12px",
          color: "var(--j-text-dim)",
        }}
        {...props}
      >
        {children}
      </td>
    );
  },

  blockquote({ children, ...props }) {
    return (
      <blockquote
        style={{
          borderLeft: "2px solid var(--j-accent)",
          margin: "12px 0",
          padding: "10px 16px",
          color: "var(--j-text-dim)",
          background: "rgba(139, 92, 246, 0.06)",
          borderRadius: "0 10px 10px 0",
          fontSize: "13px",
          lineHeight: "1.65",
        }}
        {...props}
      >
        {children}
      </blockquote>
    );
  },

  img({ src, alt, ...props }) {
    return (
      <img
        src={src}
        alt={alt}
        style={{
          maxWidth: "100%",
          borderRadius: "8px",
          border: "1px solid var(--j-border)",
          margin: "4px 0",
        }}
        {...props}
      />
    );
  },

  hr() {
    return (
      <hr
        style={{
          border: "none",
          borderTop: "1px solid var(--j-border)",
          margin: "12px 0",
        }}
      />
    );
  },

  input({ type, checked, ...props }) {
    if (type === "checkbox") {
      return (
        <input
          type="checkbox"
          checked={checked}
          readOnly
          style={{
            marginRight: "6px",
            accentColor: "var(--j-accent)",
          }}
          {...props}
        />
      );
    }
    return <input type={type} {...props} />;
  },
};

export function MarkdownContent({ content }: Props) {
  // Strip the raw ```jarvis-plan fenced blocks since the <!-- jarvis:plan --> marker
  // already renders a proper card — avoids duplicating plan content.
  const cleaned = content.replace(/```jarvis-plan[\s\S]*?```/g, '').replace(/\n{3,}/g, '\n\n');

  const parts: React.ReactNode[] = [];
  let lastIndex = 0;

  const docRe = new RegExp(DOC_MARKER_RE.source, 'g');
  const planRe = new RegExp(PLAN_MARKER_RE.source, 'g');
  type Hit = { start: number; end: number; kind: 'doc' | 'plan'; groups: string[] };
  const hits: Hit[] = [];

  let m: RegExpExecArray | null;
  while ((m = docRe.exec(cleaned)) !== null) {
    hits.push({ start: m.index, end: m.index + m[0].length, kind: 'doc', groups: m.slice(1) as string[] });
  }
  while ((m = planRe.exec(cleaned)) !== null) {
    hits.push({ start: m.index, end: m.index + m[0].length, kind: 'plan', groups: m.slice(1) as string[] });
  }
  hits.sort((a, b) => a.start - b.start);

  const pushText = (from: number, to: number, keyBase: string) => {
    const text = cleaned.slice(from, to).trim();
    if (text) {
      parts.push(
        <ReactMarkdown
          key={`md-${keyBase}`}
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[rehypeHighlight]}
          components={components}
        >
          {text}
        </ReactMarkdown>
      );
    }
  };

  for (const hit of hits) {
    if (hit.start > lastIndex) pushText(lastIndex, hit.start, String(lastIndex));
    if (hit.kind === 'doc') {
      const [id, title, format, size] = hit.groups;
      parts.push(
        <DocumentCard key={`doc-${id}-${hit.start}`} id={id!} title={title!} format={format!} size={size!} />
      );
    } else {
      const [handle, , auto, data] = hit.groups;
      parts.push(
        <PlanCard key={`plan-${handle}-${hit.start}`} handle={handle!} auto={auto === '1'} data={data!} />
      );
    }
    lastIndex = hit.end;
  }

  pushText(lastIndex, cleaned.length, `tail-${lastIndex}`);

  return <div className="markdown-content">{parts}</div>;
}
