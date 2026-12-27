import React from "react";
import {
  AlertCircle,
  Bell,
  Bot,
  CircleDashed,
  CircleDot,
  Clock,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  Laptop,
  LoaderCircle,
  MessageSquare,
  Pin,
  Terminal,
} from "lucide-react";
import type { ThreadIssueLink, ThreadLinkedPullRequest } from "../protocol/types";
import {
  SIDEBAR_ROW_LINES,
  isItemHidden,
  type NormalizedSidebarRowLayout,
  type SidebarRowLayoutToken,
  type SidebarRowLine,
} from "../state/sidebarRowLayout";
import { ProviderGlyph } from "./ProviderGlyph";
import { getProjectMonogram, isScratchProject } from "../utils/display";

export function computeProjectMonogram(
  titleRaw?: string | null,
  workspaceRoot?: string | null,
): {
  letters: string;
  title: string;
  isScratch: boolean;
  style?: React.CSSProperties;
} {
  const title = titleRaw?.trim() ?? "";
  if (isScratchProject({ title, workspaceRoot: workspaceRoot ?? "" })) {
    return { letters: "", title: "No project", isScratch: true };
  }
  const mono = getProjectMonogram({ title });
  return {
    letters: mono.initials,
    title,
    isScratch: false,
    style: { backgroundColor: mono.bg, color: mono.fg, borderColor: mono.border },
  };
}

export type SidebarThreadRowStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "working"; readonly elapsed: React.ReactNode }
  | { readonly kind: "waiting"; readonly elapsed: React.ReactNode }
  | { readonly kind: "approval" }
  | { readonly kind: "input" }
  | { readonly kind: "action" }
  | { readonly kind: "failed" }
  | { readonly kind: "done" }
  | { readonly kind: "woke" }
  | { readonly kind: "snoozed"; readonly remaining: string };

export interface SidebarThreadRowData {
  readonly title: string;
  readonly projectTitle?: string | null;
  readonly projectWorkspaceRoot?: string | null;
  readonly pinned?: boolean;
  readonly settled?: boolean;
  readonly dimmedTitle?: boolean;
  readonly environmentLabel?: string | null;
  readonly environmentTone?: string;
  readonly branch?: string | null;
  readonly worktreePath?: string | null;
  readonly runningTerminals?: number;
  readonly runningSubagents?: number;
  readonly pullRequest?: ThreadLinkedPullRequest | null;
  readonly issues?: ReadonlyArray<ThreadIssueLink>;
  readonly provider?: {
    readonly id: string;
    readonly driverKind?: string;
    readonly label?: string;
  } | null;
  readonly status: SidebarThreadRowStatus;
  readonly ageText?: string;
  readonly unreadDot?: boolean;
  readonly quickIndex?: number | null;
  readonly splitBadge?: "P1" | "P2" | null;
  readonly tags?: ReadonlyArray<string>;
  readonly onWakeSnoozed?: () => void;
}

interface SidebarThreadRowContentProps {
  readonly layout: NormalizedSidebarRowLayout;
  readonly data: SidebarThreadRowData;
  readonly compactSpacing?: boolean;
}

function worktreeBasename(path: string): string {
  const normalized = path.replaceAll("\\", "/").replace(/\/+$/, "");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function CircleCheckFilledIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="8" cy="8" r="7" fill="currentColor" />
      <path
        d="M5.1 8.1L7.1 10.1L11.1 6.1"
        stroke="var(--bg-sidebar)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function renderStatusBadge(
  status: SidebarThreadRowStatus,
  onWakeSnoozed?: () => void,
): React.ReactNode {
  switch (status.kind) {
    case "working":
      return (
        <span
          data-row-status="working"
          className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] text-[var(--accent)]"
        >
          <LoaderCircle aria-label="Working" className="w-3 h-3 animate-spin shrink-0" />
          <span>
            Working {status.elapsed}
          </span>
        </span>
      );
    case "waiting":
      return (
        <span
          data-row-status="waiting"
          className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] text-[var(--text-secondary)]"
        >
          <CircleDashed aria-label="Waiting on subagents" className="w-3 h-3 shrink-0" />
          <span>
            Waiting {status.elapsed}
          </span>
        </span>
      );
    case "approval":
      return (
        <span
          data-row-status="approval"
          className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] text-[var(--amber)]"
        >
          <AlertCircle className="w-3 h-3 shrink-0" />
          <span>Approval</span>
        </span>
      );
    case "input":
      return (
        <span
          data-row-status="input"
          className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] text-[var(--cyan)]"
        >
          <MessageSquare className="w-3 h-3 shrink-0" />
          <span>Input</span>
        </span>
      );
    case "action":
      return (
        <span
          data-row-status="action"
          className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] text-[var(--amber)]"
        >
          <AlertCircle className="w-3 h-3 shrink-0" />
          <span>Action</span>
        </span>
      );
    case "failed":
      return (
        <span
          data-row-status="failed"
          className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] font-medium text-[var(--red)]"
        >
          <AlertCircle className="w-3 h-3 shrink-0" />
          <span>Failed</span>
        </span>
      );
    case "done":
      return (
        <span
          data-row-status="done"
          className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] font-medium text-[var(--green)]"
        >
          <CircleCheckFilledIcon className="w-3 h-3 shrink-0" />
          <span>Done</span>
        </span>
      );
    case "woke":
      return (
        <span
          data-row-status="woke"
          className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] text-[var(--accent)]"
        >
          <Bell className="w-3 h-3 shrink-0" />
          <span>Woke</span>
        </span>
      );
    case "snoozed":
      return (
        <span
          data-row-status="snoozed"
          className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] text-[var(--amber)]"
        >
          <Clock className="w-3 h-3 shrink-0" />
          <span>{status.remaining}</span>
          {onWakeSnoozed && (
            <button
              type="button"
              title="Wake thread"
              onClick={(e) => {
                e.stopPropagation();
                onWakeSnoozed();
              }}
              className="px-1 py-0 rounded bg-[var(--bg-status)] border border-[var(--border)] text-[10px] text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
            >
              Wake
            </button>
          )}
        </span>
      );
    case "idle":
      return null;
  }
}

function pullRequestToneClass(state?: string): string {
  const s = (state ?? "").toLowerCase();
  if (s === "merged") return "text-[var(--purple)]";
  if (s === "closed") return "text-[var(--red)]";
  if (s === "draft") return "text-[var(--text-muted)]";
  return "text-[var(--accent)]";
}

function formatIssuesLabel(issues: ReadonlyArray<ThreadIssueLink>): string {
  if (issues.length === 1) {
    const key = issues[0]?.displayKey?.trim();
    return key ? key.replace(/^#/, "") : "1";
  }
  return `+${issues.length}`;
}

export const SidebarThreadRowContent: React.FC<SidebarThreadRowContentProps> = ({
  layout,
  data,
  compactSpacing = false,
}) => {
  const mono = computeProjectMonogram(data.projectTitle, data.projectWorkspaceRoot);
  const timeHidden = isItemHidden(layout, "time");
  const projectIconHidden = isItemHidden(layout, "projectIcon");
  const hasActiveStatus = data.status.kind !== "idle";

  let pinRendered = false;
  const renderPinOnce = () => {
    if (!data.pinned || pinRendered) return null;
    pinRendered = true;
    return <Pin className="w-3 h-3 text-[var(--text-muted)] shrink-0" aria-label="Pinned" />;
  };

  const renderToken = (
    token: SidebarRowLayoutToken,
    line: SidebarRowLine,
    key: string,
  ): { node: React.ReactNode; isContent: boolean } => {
    if (token.id === "spacer") {
      return {
        node: <span key={key} data-row-item="spacer" className="flex-1 min-w-1" aria-hidden="true" />,
        isContent: false,
      };
    }

    switch (token.id) {
      case "projectIcon":
        return {
          isContent: true,
          node: (
            <span key={key} data-row-item="projectIcon" className="inline-flex items-center gap-1 shrink-0">
              {mono.isScratch ? (
                <span
                  data-slot="project-monogram"
                  title="No project"
                  className="w-4 h-4 rounded border border-dashed border-[var(--text-muted)]/50 inline-block shrink-0"
                />
              ) : (
                <span
                  data-slot="project-monogram"
                  title={mono.title}
                  style={mono.style}
                  className="w-4 h-4 rounded border text-[9px] font-mono font-bold inline-flex items-center justify-center shrink-0"
                >
                  {mono.letters}
                </span>
              )}
              {renderPinOnce()}
            </span>
          ),
        };

      case "projectName":
        return {
          isContent: true,
          node: (
            <span
              key={key}
              data-row-item="projectName"
              className="inline-flex items-center gap-1 min-w-0 truncate text-[12px] text-[var(--text-muted)]"
            >
              {projectIconHidden && renderPinOnce()}
              <span className="truncate">{mono.title}</span>
            </span>
          ),
        };

      case "time": {
        const statusNode = renderStatusBadge(data.status, data.onWakeSnoozed);
        if (statusNode) {
          return {
            isContent: true,
            node: (
              <span key={key} data-row-item="time" className="inline-flex items-center gap-1 shrink-0">
                {statusNode}
              </span>
            ),
          };
        }
        if (!data.unreadDot && !data.ageText) {
          return { node: null, isContent: false };
        }
        return {
          isContent: true,
          node: (
            <span
              key={key}
              data-row-item="time"
              className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] text-[var(--text-muted)]"
            >
              {data.unreadDot && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0"
                  title="Unread update"
                />
              )}
              {data.ageText && <span>{data.ageText}</span>}
            </span>
          ),
        };
      }

      case "title": {
        const wrap = token.form === "wrap";
        const soloOnLine = layout[line].filter((t) => t.id !== "spacer").length === 1;
        return {
          isContent: true,
          node: (
            <span
              key={key}
              data-row-item="title"
              data-row-form={wrap ? "wrap" : "truncate"}
              className={`min-w-0 ${soloOnLine ? "w-full block" : "flex-1"} text-[13.5px] leading-snug ${
                wrap ? "line-clamp-2 break-words" : "truncate"
              } ${
                data.dimmedTitle
                  ? "text-[var(--text-secondary)]"
                  : "text-[var(--text-primary)] font-medium"
              }`}
            >
              {data.title}
            </span>
          ),
        };
      }

      case "environment": {
        const label = data.environmentLabel?.trim() || "local";
        const compact = token.form === "compact";
        return {
          isContent: true,
          node: (
            <span
              key={key}
              data-row-item="environment"
              data-row-form={compact ? "compact" : "wide"}
              title={label}
              className={`inline-flex items-center gap-1 min-w-0 font-mono text-[11px] ${
                compact ? "shrink-0" : "truncate"
              } ${data.environmentTone ?? "text-[var(--text-muted)]"}`}
            >
              <Laptop className="w-3 h-3 shrink-0 opacity-80" />
              {!compact && <span className="truncate">{label}</span>}
            </span>
          ),
        };
      }

      case "branch": {
        const isWorktree = Boolean(data.worktreePath);
        const branchName = data.branch?.trim() || (data.worktreePath ? worktreeBasename(data.worktreePath) : "");
        if (!isWorktree && !branchName) {
          return { node: null, isContent: false };
        }
        const compact = token.form === "compact";
        const tooltip = isWorktree
          ? `Worktree${branchName ? `: ${branchName}` : ""}`
          : `Branch: ${branchName}`;
        return {
          isContent: true,
          node: (
            <span
              key={key}
              data-row-item="branch"
              data-row-form={compact ? "compact" : "wide"}
              data-branch-kind={isWorktree ? "worktree" : "branch"}
              title={tooltip}
              className={`inline-flex items-center gap-1 min-w-0 font-mono text-[11px] text-[var(--text-muted)] ${
                compact ? "shrink-0" : "truncate"
              }`}
            >
              {isWorktree ? (
                <FolderGit2 className="w-3 h-3 shrink-0 opacity-80" />
              ) : (
                <GitBranch className="w-3 h-3 shrink-0 opacity-80" />
              )}
              {!compact && <span className="truncate">{branchName}</span>}
            </span>
          ),
        };
      }

      case "terminals": {
        const count = data.runningTerminals ?? 0;
        if (count <= 0) return { node: null, isContent: false };
        return {
          isContent: true,
          node: (
            <span
              key={key}
              data-row-item="terminals"
              title={`${count} running terminal${count === 1 ? "" : "s"}`}
              className="inline-flex items-center gap-0.5 shrink-0 font-mono text-[11px] text-[var(--green)]"
            >
              <Terminal className="w-3 h-3 shrink-0" />
              <span>{count}</span>
            </span>
          ),
        };
      }

      case "subagents": {
        const count = data.runningSubagents ?? 0;
        if (count <= 0) return { node: null, isContent: false };
        return {
          isContent: true,
          node: (
            <span
              key={key}
              data-row-item="subagents"
              title={`${count} running subagent${count === 1 ? "" : "s"}`}
              className="inline-flex items-center gap-0.5 shrink-0 font-mono text-[11px] text-[var(--accent)]"
            >
              <Bot className="w-3 h-3 shrink-0" />
              <span>{count}</span>
            </span>
          ),
        };
      }

      case "pullRequest": {
        const pr = data.pullRequest;
        if (!pr) return { node: null, isContent: false };
        return {
          isContent: true,
          node: (
            <span
              key={key}
              data-row-item="pullRequest"
              title={pr.title || (pr.number ? `Pull request #${pr.number}` : "Pull request")}
              className={`inline-flex items-center gap-0.5 shrink-0 font-mono text-[11px] ${pullRequestToneClass(pr.state)}`}
            >
              <GitPullRequest className="w-3 h-3 shrink-0" />
              <span>{pr.number ? String(pr.number) : "PR"}</span>
            </span>
          ),
        };
      }

      case "issues": {
        const issues = data.issues ?? [];
        if (issues.length === 0) return { node: null, isContent: false };
        const tooltip = issues
          .map((issue) => [issue.displayKey, issue.title].filter(Boolean).join(": "))
          .filter(Boolean)
          .join("\n");
        return {
          isContent: true,
          node: (
            <span
              key={key}
              data-row-item="issues"
              title={tooltip || `${issues.length} linked issue${issues.length === 1 ? "" : "s"}`}
              className="inline-flex items-center gap-0.5 shrink-0 font-mono text-[11px] text-[var(--purple)]"
            >
              <CircleDot className="w-3 h-3 shrink-0" />
              <span>{formatIssuesLabel(issues)}</span>
            </span>
          ),
        };
      }

      case "agents": {
        if (!data.provider) return { node: null, isContent: false };
        return {
          isContent: true,
          node: (
            <span
              key={key}
              data-row-item="agents"
              title={data.provider.label || data.provider.id}
              className="inline-flex items-center shrink-0"
            >
              <ProviderGlyph
                providerId={data.provider.id}
                driverKind={data.provider.driverKind}
                label={data.provider.label}
                size={13}
              />
            </span>
          ),
        };
      }
    }
  };

  const renderedLines: React.ReactNode[] = [];
  const lineGapClass = compactSpacing ? "mt-0.5" : "mt-1";

  for (const line of SIDEBAR_ROW_LINES) {
    const tokens = layout[line];
    const children: React.ReactNode[] = [];
    let hasContent = false;

    // If projectIcon & projectName are both hidden, still display Pin on the top line for pinned threads.
    if (line === "top" && data.pinned && projectIconHidden && isItemHidden(layout, "projectName")) {
      const pin = renderPinOnce();
      if (pin) {
        children.push(<React.Fragment key="pin-fallback">{pin}</React.Fragment>);
        hasContent = true;
      }
    }

    tokens.forEach((token, idx) => {
      const result = renderToken(token, line, `${line}-${idx}-${token.id}`);
      if (result.node !== null) {
        children.push(result.node);
        if (result.isContent) hasContent = true;
      }
    });

    // When `time` is hidden, active status (Working, Done, Approval, Input, Woke, Snoozed) stays at the end of the top line.
    if (line === "top" && timeHidden && hasActiveStatus) {
      const statusNode = renderStatusBadge(data.status, data.onWakeSnoozed);
      if (statusNode) {
        const hasSpacer = tokens.some((t) => t.id === "spacer");
        children.push(
          <span
            key="status-fallback"
            data-row-status-fallback="true"
            className={`${hasSpacer ? "" : "ml-auto "}inline-flex items-center shrink-0`}
          >
            {statusNode}
          </span>,
        );
        hasContent = true;
      }
    }

    // Quick-jump badge (1..9) sits cleanly at the end of the top line.
    if (line === "top" && data.quickIndex !== undefined && data.quickIndex !== null) {
      const hasSpacer = tokens.some((t) => t.id === "spacer") || (timeHidden && hasActiveStatus);
      children.push(
        <span
          key="quick-index"
          title={`Jump: g${data.quickIndex} or Alt+${data.quickIndex}`}
          className={`${hasSpacer ? "" : "ml-auto "}px-1 rounded bg-[var(--bg-status)] border border-[var(--border)] text-[var(--text-secondary)] font-mono text-[10px] shrink-0`}
        >
          {data.quickIndex}
        </span>,
      );
      hasContent = true;
    }

    // Split badge (P1 / P2) or settled badge on bottom line when present.
    if (line === "bottom" && data.splitBadge) {
      const hasSpacer = tokens.some((t) => t.id === "spacer");
      children.push(
        <span
          key="split-badge"
          className={`${hasSpacer ? "" : "ml-auto "}px-1 rounded font-mono text-[9px] font-bold shrink-0 ${
            data.splitBadge === "P1"
              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
              : "bg-[var(--purple)]/20 text-[var(--purple)]"
          }`}
        >
          {data.splitBadge}
        </span>,
      );
      hasContent = true;
    }

    const keepLine = layout.keep.includes(line);
    if (!hasContent) {
      if (!keepLine) continue;
      const minHeight = line === "middle" ? "min-h-[20px]" : "min-h-[16px]";
      renderedLines.push(
        <div
          key={line}
          data-row-line={line}
          data-row-kept="true"
          className={`${renderedLines.length > 0 ? lineGapClass : ""} flex items-center gap-1.5 ${minHeight}`}
          aria-hidden="true"
        >
          &nbsp;
        </div>,
      );
      continue;
    }

    const hasWrappedTitle = tokens.some((t) => t.id === "title" && t.form === "wrap");
    const keptMinHeight = keepLine
      ? hasWrappedTitle
        ? "min-h-[38px]"
        : line === "middle"
          ? "min-h-[20px]"
          : "min-h-[16px]"
      : "";

    renderedLines.push(
      <div
        key={line}
        data-row-line={line}
        className={`${renderedLines.length > 0 ? lineGapClass : ""} flex items-center gap-1.5 min-w-0 ${keptMinHeight}`}
      >
        {children}
      </div>,
    );
  }

  const tags = data.tags ?? [];

  return (
    <>
      {renderedLines}
      {tags.length > 0 && (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {tags.slice(0, 3).map((tag) => (
            <span
              key={tag}
              className="px-1.5 py-0 rounded bg-[var(--bg-status)] border border-[var(--border)] text-[var(--text-secondary)] text-[10px] font-mono truncate max-w-[110px]"
            >
              #{tag}
            </span>
          ))}
          {tags.length > 3 && (
            <span className="text-[10px] font-mono text-[var(--text-muted)]">
              +{tags.length - 3}
            </span>
          )}
        </div>
      )}
    </>
  );
};
