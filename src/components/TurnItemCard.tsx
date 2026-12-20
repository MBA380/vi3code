import React from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  FileCode2,
  FileSearch,
  Globe,
  Info,
  ShieldAlert,
  Sparkles,
  Terminal,
  User,
  Wrench,
  X,
} from "lucide-react";
import type { TurnItem } from "../protocol/types";

interface TurnItemCardProps {
  readonly item: TurnItem;
  readonly selected: boolean;
  readonly expanded: boolean;
  readonly onSelect: () => void;
  readonly onToggleExpand: () => void;
  readonly onApprove?: (requestId: string, decision: "accept" | "acceptForSession" | "decline") => void;
}

function renderDiffSnippet(diffStr: string) {
  const lines = diffStr.split("\n").slice(0, 60);
  return (
    <pre className="mt-2 rounded bg-[var(--bg-status)] border border-[var(--border)] p-2.5 text-[11px] leading-relaxed font-mono overflow-x-auto">
      {lines.map((line, i) => {
        const cls = line.startsWith("+") && !line.startsWith("+++")
          ? "text-[var(--green)] bg-[var(--green-soft)] block -mx-2.5 px-2.5"
          : line.startsWith("-") && !line.startsWith("---")
            ? "text-[var(--red)] bg-[var(--red-soft)] block -mx-2.5 px-2.5"
            : line.startsWith("@@")
              ? "text-[var(--purple)] block"
              : "text-[var(--text-secondary)] block";
        return (
          <span key={i} className={cls}>
            {line || " "}
          </span>
        );
      })}
    </pre>
  );
}

export const TurnItemCard: React.FC<TurnItemCardProps> = ({
  item,
  selected,
  expanded,
  onSelect,
  onToggleExpand,
  onApprove,
}) => {
  const selectionRing = selected
    ? "ring-1 ring-[var(--border-focus)] bg-[var(--accent-soft)]/30"
    : "hover:bg-[var(--bg-hover)]/40";

  if (item.type === "user_message") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`group rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 py-2.5 transition-colors cursor-pointer ${selectionRing}`}
      >
        <div className="flex items-center gap-2 mb-1.5 text-[11px] font-mono text-[var(--text-muted)]">
          <User className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span className="text-[var(--accent)] font-semibold uppercase tracking-wider">YOU</span>
          {selected && <span className="ml-auto text-[10px] text-[var(--accent)]">yy yank</span>}
        </div>
        <div className="text-sm text-[var(--text-primary)] whitespace-pre-wrap leading-relaxed">
          {item.text}
        </div>
      </div>
    );
  }

  if (item.type === "assistant_message") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`group rounded-lg border border-transparent px-3.5 py-2.5 transition-colors cursor-pointer ${selectionRing}`}
      >
        <div className="flex items-center gap-2 mb-1.5 text-[11px] font-mono text-[var(--text-muted)]">
          <Bot className="w-3.5 h-3.5 text-[var(--green)]" />
          <span className="text-[var(--green)] font-semibold uppercase tracking-wider">AGENT</span>
          {item.streaming && (
            <span className="inline-flex items-center gap-1 text-[10px] text-[var(--amber)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--amber)] animate-pulse" />
              streaming
            </span>
          )}
          {selected && <span className="ml-auto text-[10px] text-[var(--accent)]">yy yank</span>}
        </div>
        <div className="vi-prose">
          <Markdown remarkPlugins={[remarkGfm]}>{item.text || "…"}</Markdown>
        </div>
      </div>
    );
  }

  if (item.type === "reasoning") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--border)]/80 bg-[var(--bg-panel)]/70 px-3 py-2 text-xs transition-colors cursor-pointer ${selectionRing}`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand();
          }}
          className="w-full flex items-center gap-2 text-left text-[var(--text-secondary)]"
        >
          {expanded ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
          <Brain className="w-3.5 h-3.5 text-[var(--purple)] shrink-0" />
          <span className="font-mono text-[11px] text-[var(--purple)]">
            {item.title || "Reasoning"}
          </span>
          {!expanded && (
            <span className="truncate text-[var(--text-muted)] ml-1">
              {item.text.slice(0, 90)}
            </span>
          )}
          <span className="ml-auto font-mono text-[10px] text-[var(--text-muted)]">
            {expanded ? "zc fold" : "zo unfold"}
          </span>
        </button>
        {expanded && (
          <div className="mt-2 pl-5 text-[12px] text-[var(--text-secondary)] whitespace-pre-wrap font-mono leading-relaxed border-l border-[var(--border)]">
            {item.text}
          </div>
        )}
      </div>
    );
  }

  if (item.type === "command_execution") {
    const failed = item.outputIndicatesFailure || (typeof item.exitCode === "number" && item.exitCode !== 0);
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs transition-colors cursor-pointer ${selectionRing}`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand();
          }}
          className="w-full flex items-center gap-2 text-left"
        >
          {expanded ? <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />}
          <Terminal className={`w-3.5 h-3.5 shrink-0 ${failed ? "text-[var(--red)]" : "text-[var(--cyan)]"}`} />
          <span className="font-mono text-[12px] text-[var(--text-primary)] truncate">
            {item.input}
          </span>
          <span className="ml-auto flex items-center gap-1.5 font-mono text-[10px] shrink-0">
            {item.status === "running" ? (
              <span className="text-[var(--amber)] animate-pulse">running</span>
            ) : typeof item.exitCode === "number" ? (
              <span className={failed ? "text-[var(--red)]" : "text-[var(--green)]"}>
                exit {item.exitCode}
              </span>
            ) : null}
          </span>
        </button>
        {expanded && (
          <pre className="mt-2 rounded bg-[var(--bg-status)] border border-[var(--border)] p-2.5 text-[11px] text-[var(--text-secondary)] font-mono overflow-x-auto max-h-64 whitespace-pre-wrap">
            {item.output || (item.outputOmitted ? "(output withheld by server)" : "(no output)")}
          </pre>
        )}
      </div>
    );
  }

  if (item.type === "file_change") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs transition-colors cursor-pointer ${selectionRing}`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand();
          }}
          className="w-full flex items-center gap-2 text-left"
        >
          {expanded ? <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />}
          <FileCode2 className="w-3.5 h-3.5 text-[var(--amber)] shrink-0" />
          <span className="font-mono text-[12px] text-[var(--text-primary)] truncate">
            {item.fileName}
          </span>
          {item.operation && (
            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] font-mono text-[10px] text-[var(--text-muted)]">
              {item.operation}
            </span>
          )}
          <span className="ml-auto flex items-center gap-2 font-mono text-[11px] shrink-0">
            {typeof item.additions === "number" && (
              <span className="text-[var(--green)]">+{item.additions}</span>
            )}
            {typeof item.deletions === "number" && (
              <span className="text-[var(--red)]">-{item.deletions}</span>
            )}
          </span>
        </button>
        {expanded && item.diffStr && renderDiffSnippet(item.diffStr)}
      </div>
    );
  }

  if (item.type === "approval_request") {
    const pending = item.status === "waiting" || item.status === "running";
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-lg border px-3.5 py-3 text-xs transition-colors cursor-pointer ${
          pending
            ? "border-[var(--amber)]/70 bg-[var(--amber-soft)]"
            : "border-[var(--border)] bg-[var(--bg-panel)]"
        } ${selectionRing}`}
      >
        <div className="flex items-center gap-2 mb-1.5">
          <ShieldAlert className={`w-4 h-4 shrink-0 ${pending ? "text-[var(--amber)]" : "text-[var(--text-muted)]"}`} />
          <span className="font-mono font-semibold text-[var(--text-primary)]">
            {item.title || `Approval Required (${item.requestKind ?? "action"})`}
          </span>
          <span className="ml-auto font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-[var(--bg-status)] text-[var(--text-secondary)]">
            {item.status}
          </span>
        </div>
        {item.prompt && (
          <pre className="my-2 rounded bg-[var(--bg-status)] border border-[var(--border)] p-2 font-mono text-[11px] text-[var(--cyan)] overflow-x-auto whitespace-pre-wrap">
            {item.prompt}
          </pre>
        )}
        {item.reason && <p className="text-[var(--text-secondary)] mb-2.5">{item.reason}</p>}
        {pending && onApprove && (
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onApprove(item.requestId, "accept");
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[var(--green)] text-[#0b0e14] font-mono font-semibold text-[11px] hover:opacity-90 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              Approve <kbd className="opacity-75 text-[10px]">[A]</kbd>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onApprove(item.requestId, "acceptForSession");
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-primary)] font-mono text-[11px] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              Allow Session
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onApprove(item.requestId, "decline");
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[var(--red-soft)] border border-[var(--red)]/40 text-[var(--red)] font-mono text-[11px] hover:opacity-90 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Decline <kbd className="opacity-75 text-[10px]">[D]</kbd>
            </button>
          </div>
        )}
      </div>
    );
  }

  if (item.type === "proposed_plan") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-lg border border-[var(--purple)]/40 bg-[var(--bg-panel)] px-3.5 py-3 transition-colors cursor-pointer ${selectionRing}`}
      >
        <div className="flex items-center gap-2 mb-2 text-[11px] font-mono text-[var(--purple)]">
          <Sparkles className="w-3.5 h-3.5" />
          <span className="font-semibold uppercase tracking-wider">PROPOSED PLAN</span>
        </div>
        <div className="vi-prose">
          <Markdown remarkPlugins={[remarkGfm]}>{item.markdown}</Markdown>
        </div>
      </div>
    );
  }

  if (item.type === "todo_list") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs transition-colors cursor-pointer ${selectionRing}`}
      >
        <div className="flex items-center gap-2 mb-1.5 font-mono text-[11px] text-[var(--cyan)]">
          <ClipboardList className="w-3.5 h-3.5" />
          <span>Checklist ({item.steps.length})</span>
        </div>
        <ul className="space-y-1">
          {item.steps.map((step, i) => (
            <li key={step.id ?? i} className="flex items-center gap-2 text-[var(--text-secondary)]">
              <CheckCircle2
                className={`w-3.5 h-3.5 shrink-0 ${
                  step.status === "completed" || step.status === "done"
                    ? "text-[var(--green)]"
                    : step.status === "in_progress"
                      ? "text-[var(--amber)]"
                      : "text-[var(--text-muted)]"
                }`}
              />
              <span>{step.title ?? step.text ?? "Step"}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (item.type === "error") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--red)]/50 bg-[var(--red-soft)] px-3 py-2.5 text-xs text-[var(--red)] cursor-pointer ${selectionRing}`}
      >
        <div className="flex items-center gap-2 font-mono font-semibold mb-1">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>Error {item.failure.code ? `(${item.failure.code})` : ""}</span>
        </div>
        <div className="font-mono text-[11px] whitespace-pre-wrap">{item.failure.message}</div>
      </div>
    );
  }

  if (item.type === "system_notice") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs text-[var(--text-secondary)] flex items-center gap-2 cursor-pointer ${selectionRing}`}
      >
        <Info className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
        <span>{item.message}</span>
      </div>
    );
  }

  if (item.type === "file_search" || item.type === "web_search") {
    const isWeb = item.type === "web_search";
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs cursor-pointer ${selectionRing}`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand();
          }}
          className="w-full flex items-center gap-2 text-left"
        >
          {expanded ? <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" /> : <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
          {isWeb ? (
            <Globe className="w-3.5 h-3.5 text-[var(--cyan)]" />
          ) : (
            <FileSearch className="w-3.5 h-3.5 text-[var(--cyan)]" />
          )}
          <span className="font-mono text-[var(--text-primary)] truncate">
            {item.type === "web_search"
              ? `Web search: ${item.patterns?.join(", ") ?? ""}`
              : `Search: ${item.pattern ?? ""}`}
          </span>
        </button>
        {expanded && (
          <pre className="mt-2 rounded bg-[var(--bg-status)] p-2 text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto max-h-48">
            {JSON.stringify(item.results ?? [], null, 2)}
          </pre>
        )}
      </div>
    );
  }

  // Forward-compatible renderer for dynamic_tool, subagent, or any future upstream Orchestration v2 turn item
  return (
    <div
      onClick={onSelect}
      data-item-id={item.id}
      className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs cursor-pointer ${selectionRing}`}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleExpand();
        }}
        className="w-full flex items-center gap-2 text-left"
      >
        {expanded ? <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" /> : <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
        <Wrench className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        <span className="font-mono text-[var(--text-secondary)] truncate">
          {item.title ||
            ("toolName" in item && typeof item.toolName === "string" ? item.toolName : item.type)}
        </span>
        <span className="ml-auto font-mono text-[10px] text-[var(--text-muted)]">{item.status}</span>
      </button>
      {expanded && (
        <pre className="mt-2 rounded bg-[var(--bg-status)] p-2 text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto max-h-56">
          {JSON.stringify(item, null, 2)}
        </pre>
      )}
    </div>
  );
};
