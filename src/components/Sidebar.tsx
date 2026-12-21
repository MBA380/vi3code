import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderGit2,
  FolderPlus,
  GitBranch,
  GitPullRequest,
  Laptop,
  ListFilter,
  Rows3,
  PanelLeft,
  ListTree,
  LoaderCircle,
  Pin,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  SplitSquareHorizontal,
  SquarePen,
} from "lucide-react";
import type { ProjectShell, ThreadShell } from "../protocol/types";
import { SIDEBAR_FILTERS, isThreadAttention, isThreadRunning, workspaceStore } from "../state/store";
import type { SidebarFilter, SidebarViewMode } from "../vim/types";

export type SidebarSection = "pinned" | "active" | "working" | "settled" | "archived" | "tree";

export type SidebarRow =
  | { readonly kind: "project"; readonly project: ProjectShell; readonly count: number }
  | {
      readonly kind: "shelf";
      readonly shelf: "working" | "settled";
      readonly label: string;
      readonly count: number;
      readonly open: boolean;
    }
  | {
      readonly kind: "thread";
      readonly thread: ThreadShell;
      readonly project: ProjectShell | undefined;
      readonly section: SidebarSection;
      readonly quickIndex: number | null;
    };

/**
 * Matches upstream `isListedThreadLineage` (`orchestrationV2.ts`):
 * subagents, side chats, workflow steps, and delegated child tasks never clutter the sidebar.
 */
export function isListedSidebarThread(thread: ThreadShell): boolean {
  if (thread.deletedAt) return false;
  const lineage = thread.lineage;
  if (lineage) {
    if (lineage.relationshipToParent === "subagent") return false;
    if (lineage.sideChat === true) return false;
    if (lineage.workflowStep === true) return false;
  }
  if (thread.id.includes(":delegated-task:")) return false;
  return true;
}

/** Matches upstream `isThreadWorking` (`threadInbox.ts`): running and NOT waiting on user input/approval. */
export function isSidebarWorkingThread(thread: ThreadShell): boolean {
  if (thread.pendingRuntimeRequest || thread.status === "waiting") return false;
  return isThreadRunning(thread);
}

function parseMs(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function activeReturnMs(thread: ThreadShell): number {
  return Math.max(
    parseMs(thread.createdAt),
    parseMs(thread.unsettledAt),
    parseMs(thread.latestRunRequestedAt),
    parseMs(thread.latestRunCompletedAt),
    parseMs(thread.updatedAt),
  );
}

function workingSendMs(thread: ThreadShell): number {
  return Math.max(
    parseMs(thread.createdAt),
    parseMs(
      thread.latestUserAuthoredMessageAt ??
        thread.latestUserMessageAt ??
        thread.latestRunRequestedAt ??
        thread.activityRunStartedAt ??
        thread.latestRunStartedAt ??
        thread.updatedAt,
    ),
  );
}

function settledTimestampMs(thread: ThreadShell): number {
  const settled = parseMs(thread.settledAt);
  if (settled > 0) return settled;
  return Math.max(
    parseMs(thread.latestUserMessageAt),
    parseMs(thread.latestRunRequestedAt),
    parseMs(thread.latestRunStartedAt),
    parseMs(thread.latestRunCompletedAt),
    parseMs(thread.updatedAt),
  );
}

function comparePinned(a: ThreadShell, b: ThreadShell): number {
  if (a.pinOrderKey && b.pinOrderKey && a.pinOrderKey !== b.pinOrderKey) {
    return a.pinOrderKey < b.pinOrderKey ? -1 : 1;
  }
  return parseMs(b.pinnedAt) - parseMs(a.pinnedAt) || activeReturnMs(b) - activeReturnMs(a) || a.id.localeCompare(b.id);
}

function compareActiveReturn(a: ThreadShell, b: ThreadShell): number {
  return activeReturnMs(b) - activeReturnMs(a) || a.id.localeCompare(b.id);
}

function compareWorkingSend(a: ThreadShell, b: ThreadShell): number {
  return workingSendMs(b) - workingSendMs(a) || a.id.localeCompare(b.id);
}

function compareSettled(a: ThreadShell, b: ThreadShell): number {
  return (
    settledTimestampMs(b) - settledTimestampMs(a) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

export function buildSidebarRows(
  projects: ReadonlyArray<ProjectShell>,
  threads: ReadonlyArray<ThreadShell>,
  archivedThreads: ReadonlyArray<ThreadShell>,
  filter: SidebarFilter,
  search: string,
  collapsedProjects: Readonly<Record<string, boolean>>,
  viewMode: SidebarViewMode = "activity",
  workingShelfOpen = true,
  settledShelfOpen = false,
): { rows: SidebarRow[]; indexedThreads: ThreadShell[] } {
  const source = filter === "archived" ? archivedThreads : threads;
  const q = search.trim().toLowerCase();
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  const listed = source.filter((t) => {
    if (!isListedSidebarThread(t)) return false;
    if (filter === "active" && t.settledAt) return false;
    if (filter === "running" && !isSidebarWorkingThread(t)) return false;
    if (filter === "attention" && !isThreadAttention(t)) return false;
    if (q) {
      const projTitle = projectMap.get(t.projectId)?.title ?? "";
      const hay = `${t.title} ${projTitle} ${t.branch ?? ""} ${t.modelSelection?.model ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Project Tree view (toggleable via `M` — still hides subagents cleanly)
  if (viewMode === "tree" && filter !== "archived") {
    const sorted = [...listed].sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinnedAt)) - Number(Boolean(a.pinnedAt));
      if (pinDiff !== 0) return pinDiff;
      const settledDiff = Number(Boolean(a.settledAt)) - Number(Boolean(b.settledAt));
      if (settledDiff !== 0) return settledDiff;
      return activeReturnMs(b) - activeReturnMs(a);
    });
    const indexedThreads: ThreadShell[] = [];
    function quickIndex(thread: ThreadShell) {
      return indexedThreads.length < 9 ? indexedThreads.push(thread) : null;
    }
    const groups = new Map<string, ThreadShell[]>();
    for (const t of sorted) {
      const group = groups.get(t.projectId) ?? [];
      group.push(t);
      groups.set(t.projectId, group);
    }
    const rows: SidebarRow[] = [];
    for (const project of projects) {
      const group = groups.get(project.id) ?? [];
      if ((q || filter !== "all") && !group.length) continue;
      rows.push({ kind: "project", project, count: group.length });
      if (q || !collapsedProjects[project.id]) {
        for (const t of group) {
          rows.push({
            kind: "thread",
            thread: t,
            project,
            section: "tree",
            quickIndex: quickIndex(t),
          });
        }
      }
    }
    for (const [id, group] of groups) {
      if (!projectMap.has(id)) {
        for (const t of group) {
          rows.push({
            kind: "thread",
            thread: t,
            project: undefined,
            section: "tree",
            quickIndex: quickIndex(t),
          });
        }
      }
    }
    return { rows, indexedThreads };
  }

  // Dedicated filters and searches show matches at the top, even in a closed shelf.
  if (filter === "archived" || filter === "running" || filter === "attention" || q) {
    const sorted = [...listed].sort(filter === "archived" ? compareSettled : filter === "running" ? compareWorkingSend : compareActiveReturn);
    const indexedThreads = sorted.slice(0, 9);
    const indexById = new Map(indexedThreads.map((t, idx) => [t.id, idx + 1]));
    return {
      rows: sorted.map((t) => ({
        kind: "thread" as const,
        thread: t,
        project: projectMap.get(t.projectId),
        section: filter === "archived" ? "archived" : t.settledAt ? "settled" : isSidebarWorkingThread(t) ? "working" : "active",
        quickIndex: indexById.get(t.id) ?? null,
      })),
      indexedThreads,
    };
  }

  // Default T3 Code Sidebar Partitioning: Pinned -> Active (Inbox) -> Working shelf -> Settled shelf
  const pinned: ThreadShell[] = [];
  const active: ThreadShell[] = [];
  const working: ThreadShell[] = [];
  const settled: ThreadShell[] = [];

  for (const t of listed) {
    if (t.settledAt) {
      settled.push(t);
    } else if (t.pinnedAt) {
      pinned.push(t);
    } else if (isSidebarWorkingThread(t)) {
      working.push(t);
    } else {
      active.push(t);
    }
  }

  pinned.sort(comparePinned);
  active.sort(compareActiveReturn);
  working.sort(compareWorkingSend);
  settled.sort(compareSettled);

  const orderedForIndex = [
    ...pinned,
    ...active,
    ...(workingShelfOpen ? working : []),
    ...(settledShelfOpen ? settled : []),
  ];
  const indexedThreads = orderedForIndex.slice(0, 9);
  const indexById = new Map(indexedThreads.map((t, idx) => [t.id, idx + 1]));

  const rows: SidebarRow[] = [];
  for (const t of pinned) {
    rows.push({
      kind: "thread",
      thread: t,
      project: projectMap.get(t.projectId),
      section: "pinned",
      quickIndex: indexById.get(t.id) ?? null,
    });
  }
  for (const t of active) {
    rows.push({
      kind: "thread",
      thread: t,
      project: projectMap.get(t.projectId),
      section: "active",
      quickIndex: indexById.get(t.id) ?? null,
    });
  }

  if (working.length > 0) {
    rows.push({
      kind: "shelf",
      shelf: "working",
      label: "Working",
      count: working.length,
      open: workingShelfOpen,
    });
    if (workingShelfOpen) {
      for (const t of working) {
        rows.push({
          kind: "thread",
          thread: t,
          project: projectMap.get(t.projectId),
          section: "working",
          quickIndex: indexById.get(t.id) ?? null,
        });
      }
    }
  }

  if (settled.length > 0 && filter !== "active") {
    rows.push({
      kind: "shelf",
      shelf: "settled",
      label: "Settled",
      count: settled.length,
      open: settledShelfOpen,
    });
    if (settledShelfOpen) {
      for (const t of settled) {
        rows.push({
          kind: "thread",
          thread: t,
          project: projectMap.get(t.projectId),
          section: "settled",
          quickIndex: indexById.get(t.id) ?? null,
        });
      }
    }
  }

  return { rows, indexedThreads };
}

function formatRelativeAge(ms: number, nowMs: number): string {
  if (!ms) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 60) return `${Math.max(1, diffSec)}s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

function formatWorkingElapsed(thread: ThreadShell, nowMs: number): string {
  const start =
    parseMs(thread.activityRunStartedAt) ||
    parseMs(thread.latestRunStartedAt) ||
    parseMs(thread.latestRunRequestedAt) ||
    parseMs(thread.updatedAt);
  if (!start) return "…";
  const secs = Math.max(1, Math.floor((nowMs - start) / 1000));
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}m ${s}s`;
}

const MONOGRAM_COLORS = [
  "bg-amber-500/20 text-amber-300 border-amber-500/30",
  "bg-purple-500/20 text-purple-300 border-purple-500/30",
  "bg-sky-500/20 text-sky-300 border-sky-500/30",
  "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  "bg-rose-500/20 text-rose-300 border-rose-500/30",
];

function projectMonogram(project: ProjectShell | undefined): {
  letters: string;
  title: string;
  isScratch: boolean;
  tone: string;
} {
  const title = project?.title?.trim() ?? "";
  const isScratch =
    !title ||
    title.toLowerCase() === "scratch" ||
    title.toLowerCase() === "no project" ||
    project?.workspaceRoot?.includes("/.t3/scratch");
  if (isScratch) {
    return { letters: "", title: "No project", isScratch: true, tone: "" };
  }
  const words = title.split(/[\s_-]+/).filter(Boolean);
  const letters =
    words.length >= 2
      ? `${words[0]![0]}${words[1]![0]}`.toUpperCase()
      : title.slice(0, 2).toUpperCase();
  let hash = 0;
  for (let i = 0; i < title.length; i++) hash = (hash * 31 + title.charCodeAt(i)) | 0;
  const tone = MONOGRAM_COLORS[Math.abs(hash) % MONOGRAM_COLORS.length]!;
  return { letters, title, isScratch: false, tone };
}

const filterLabels: Record<SidebarFilter, string> = {
  all: "All threads", active: "Active", running: "Working", attention: "Needs attention", archived: "Archived",
};

interface SidebarProps {
  readonly overlay?: boolean;
  readonly viewMode: SidebarViewMode;
  readonly projects: ReadonlyArray<ProjectShell>;
  readonly threads: ReadonlyArray<ThreadShell>;
  readonly archivedThreads: ReadonlyArray<ThreadShell>;
  readonly primaryThreadId: string | null;
  readonly secondaryThreadId: string | null;
  readonly active: boolean;
  readonly filter: SidebarFilter;
  readonly search: string;
  readonly cursor: number;
  readonly collapsedProjects: Readonly<Record<string, boolean>>;
  readonly hostname?: string;
  readonly rows: ReadonlyArray<SidebarRow>;
}

export const Sidebar: React.FC<SidebarProps> = ({
  overlay = false,
  viewMode,
  primaryThreadId,
  secondaryThreadId,
  active,
  filter,
  search,
  cursor,
  collapsedProjects,
  hostname,
  rows,
}) => {
  const asideRef = React.useRef<HTMLElement | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasWorking = rows.some(
    (r) => r.kind === "thread" && isSidebarWorkingThread(r.thread),
  );
  useEffect(() => {
    const interval = setInterval(() => setNowMs(Date.now()), hasWorking ? 1000 : 30_000);
    return () => clearInterval(interval);
  }, [hasWorking]);

  useEffect(() => {
    if (!active || !asideRef.current) return;
    const el = asideRef.current.querySelector<HTMLElement>(`[data-sidebar-idx="${cursor}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [active, cursor, rows.length]);

  const firstShelfIdx =
    viewMode === "activity" && filter !== "archived"
      ? rows.findIndex((r) => r.kind === "shelf")
      : -1;
  const topRows = firstShelfIdx >= 0 ? rows.slice(0, firstShelfIdx) : rows;
  const bottomRows = firstShelfIdx >= 0 ? rows.slice(firstShelfIdx) : [];

  const renderThreadCard = (
    row: Extract<SidebarRow, { kind: "thread" }>,
    index: number,
  ) => {
    const { thread, quickIndex, section } = row;
    const isCursor = active && index === cursor;
    const isPrimary = thread.id === primaryThreadId;
    const isSecondary = thread.id === secondaryThreadId;
    const working = isSidebarWorkingThread(thread);
    const waiting = Boolean(thread.pendingRuntimeRequest || thread.status === "waiting");
    const attention = isThreadAttention(thread);
    const settled = Boolean(thread.settledAt);
    const mono = projectMonogram(row.project);
    const pr = thread.linkedPullRequest ?? thread.branchPullRequest;
    const ageMs = settled ? settledTimestampMs(thread) : activeReturnMs(thread);
    const ageText = formatRelativeAge(ageMs, nowMs);

    return (
      <div
        key={thread.id}
        data-sidebar-idx={index}
        title={thread.title}
        onClick={(e) => {
          e.stopPropagation();
          workspaceStore.setActivePane("sidebar");
          workspaceStore.setSidebarCursor(index);
          workspaceStore.openThread(thread.id, {
            split: e.shiftKey || e.metaKey,
            focus: overlay,
          });
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          workspaceStore.openThread(thread.id, { focus: true });
        }}
        className={`group relative rounded-xl px-3 py-2.5 transition-colors cursor-pointer ${
          isCursor
            ? "bg-[var(--bg-active)] ring-1 ring-[var(--border-focus)]"
            : isPrimary || isSecondary
              ? "bg-[var(--bg-elevated)]"
              : "hover:bg-[var(--bg-hover)]/70"
        }`}
      >
        {/* Row 1: Project Monogram + Pin + Project Name | Working timer / Relative Age */}
        <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
          {mono.isScratch ? (
            <span className="w-4 h-4 rounded border border-dashed border-[var(--text-muted)]/50 inline-block shrink-0" />
          ) : (
            <span
              className={`w-4 h-4 rounded border text-[9px] font-mono font-bold inline-flex items-center justify-center shrink-0 ${mono.tone}`}
            >
              {mono.letters}
            </span>
          )}
          {thread.pinnedAt && <Pin className="w-3 h-3 text-[var(--text-muted)] shrink-0" />}
          <span className="truncate">{mono.title}</span>

          <div className="ml-auto flex items-center gap-1.5 shrink-0 font-mono text-[11px]">
            {working ? (
              <span className="inline-flex items-center gap-1 text-[var(--accent)]">
                <LoaderCircle aria-label="Working" className="w-3 h-3 animate-spin shrink-0" />
                <span><span className="hidden xl:inline">Working </span>{formatWorkingElapsed(thread, nowMs)}</span>
              </span>
            ) : waiting ? (
              <span className="inline-flex items-center gap-1 text-[var(--amber)]">
                <AlertCircle className="w-3 h-3 shrink-0" />
                <span>Action</span>
              </span>
            ) : (
              <>
                {attention && !settled && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0" title="Unread update" />
                )}
                {ageText && <span>{ageText}</span>}
              </>
            )}
            {quickIndex !== null && (
              <span
                title={`Jump: g${quickIndex} or Alt+${quickIndex}`}
                className="px-1 rounded bg-[var(--bg-status)] border border-[var(--border)] text-[var(--text-secondary)] text-[10px]"
              >
                {quickIndex}
              </span>
            )}
          </div>
        </div>

        {/* Row 2: Thread Title */}
        <div
          className={`mt-1 text-[13.5px] leading-snug line-clamp-2 break-words ${
            settled && !isPrimary && !isSecondary && !isCursor
              ? "text-[var(--text-secondary)]"
              : "text-[var(--text-primary)] font-medium"
          }`}
        >
          {thread.title}
        </div>

        {/* Row 3: Host / Branch + Split / Provider / PR badges */}
        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] font-mono">
          {thread.branch ? (
            <span className="inline-flex items-center gap-1 truncate">
              <GitBranch className="w-3 h-3 shrink-0 opacity-75" />
              <span className="truncate">{thread.branch}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 truncate">
              <Laptop className="w-3 h-3 shrink-0 opacity-75" />
              <span className="truncate">{hostname || "local"}</span>
            </span>
          )}
          {pr && (
            <span
              title={pr.title}
              className="inline-flex items-center gap-0.5 shrink-0 px-1 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px]"
            >
              <GitPullRequest className="w-2.5 h-2.5" />
              {pr.number ? `#${pr.number}` : "PR"}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1 shrink-0">
            {isPrimary && secondaryThreadId && (
              <span className="px-1 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[9px] font-bold">
                P1
              </span>
            )}
            {isSecondary && (
              <span className="px-1 rounded bg-[var(--purple)]/20 text-[var(--purple)] text-[9px] font-bold">
                P2
              </span>
            )}
            {section === "settled" && (
              <CheckCircle2 className="w-3 h-3 text-[var(--text-muted)]/70" />
            )}
          </div>
        </div>

        {/* Hover quick actions */}
        <div className="invisible group-hover:visible absolute right-2 bottom-1.5 flex items-center gap-1 transition-opacity">
          <button
            type="button"
            title={thread.archivedAt ? "Restore" : "Archive (dd)"}
            onClick={(e) => {
              e.stopPropagation();
              void workspaceStore.updateThread(thread.id, {
                type: "archive",
                archived: !thread.archivedAt,
              });
            }}
            className="p-1 rounded-md bg-[var(--bg-status)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--amber)] cursor-pointer"
          >
            <Archive size={11} />
          </button>
          <button
            type="button"
            title="Open in vertical split (v)"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.openThread(thread.id, { split: true, focus: true });
            }}
            className="p-1 rounded-md bg-[var(--bg-status)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
          >
            <SplitSquareHorizontal size={11} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside
      ref={asideRef}
      onClick={() => workspaceStore.setActivePane("sidebar")}
      className={`${
        overlay
          ? "absolute inset-y-0 z-30 shadow-2xl left-0 w-[min(86vw,320px)]"
          : "w-[244px] xl:w-[280px] max-w-[42vw]"
      } shrink-0 flex flex-col bg-[var(--bg-sidebar)] border-r transition-colors select-none ${
        active ? "border-r-[var(--border-focus)]" : "border-r-[var(--border)]"
      }`}
    >
      {/* Top Bar — matches T3 Code's 52px titlebar overlay + clickable Search / Filter / New Thread */}
      <div className="vi-drag-region vi-desktop-left-inset h-[52px] px-3 flex items-center gap-1.5 border-b border-[var(--border)] shrink-0">
        <button
          type="button"
          title="Search all threads (Space /)"
          onClick={(e) => {
            e.stopPropagation();
            workspaceStore.setActiveModal("thread-search");
          }}
          className="flex-1 min-w-0 flex items-center gap-2 px-2.5 h-8 rounded-lg bg-[var(--bg-panel)] border border-[var(--border)] text-[13px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          <Search size={15} className="shrink-0" />
          <span className="truncate">Search</span>
          <kbd className="ml-auto text-[10px] whitespace-nowrap">Space /</kbd>
        </button>

        <button
          type="button"
          title="New thread (Space n)"
          onClick={(e) => {
            e.stopPropagation();
            workspaceStore.setActiveModal("new-thread");
          }}
          className="vi-no-drag p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
        >
          <SquarePen size={17} />
        </button>
      </div>

      <div className="flex items-center gap-1 px-3 pt-2.5">
        <label title="Filter threads (Tab / Shift+Tab)" className="relative flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-[13px] font-semibold hover:bg-[var(--bg-hover)] focus-within:ring-1 focus-within:ring-[var(--accent)]">
          <ListFilter size={15} className="shrink-0 text-[var(--text-muted)]" />
          <span className="truncate">{filterLabels[filter]}</span>
          <ChevronDown size={13} className="shrink-0 text-[var(--text-muted)]" />
          <select aria-label="Filter threads" value={filter}
            className="absolute inset-0 w-full opacity-0 cursor-pointer"
            onChange={e => {
              workspaceStore.setSidebarFilter(e.currentTarget.value as SidebarFilter);
              e.currentTarget.blur();
            }}>
            {SIDEBAR_FILTERS.map(f => <option key={f} value={f}>{filterLabels[f]}</option>)}
          </select>
        </label>
        <div className="ml-auto" />
        <button
          type="button"
          title={
            viewMode === "activity"
              ? "Switch to Project Tree view (M)"
              : "Switch to Default T3 Code view (M)"
          }
          onClick={(e) => {
            e.stopPropagation();
            workspaceStore.toggleSidebarViewMode();
          }}
          className={`vi-no-drag p-1.5 rounded-md hover:bg-[var(--bg-hover)] cursor-pointer transition-colors ${
            viewMode === "tree"
              ? "text-[var(--accent)] bg-[var(--accent-soft)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          {viewMode === "activity" ? <Rows3 size={15} /> : <ListTree size={15} />}
        </button>

      </div>
      {search && (
        <button className="mx-3 mt-1 flex gap-2 items-center rounded-md bg-[var(--accent-soft)] px-2 py-1 text-xs text-[var(--accent)]"
          onClick={() => workspaceStore.setSidebarSearch("")}>
          <span className="truncate">/{search}</span><span className="ml-auto">Clear</span>
        </button>
      )}

      {/* Main Scrollable Top Area: Pinned + Active (Inbox) Threads (or Project Tree / Archived) */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2 py-2 space-y-1">
        {topRows.length === 0 && bottomRows.length === 0 && (
          <div className="px-3 py-8 text-center text-[13px] text-[var(--text-muted)]">
            {search || filter !== "all" ? (
              <>
                <p>{search ? "No matching threads" : "No threads in this view"}</p>
                <button className="mt-2 text-[var(--accent)]" onClick={() => {
                  workspaceStore.setSidebarSearch("");
                  workspaceStore.setSidebarFilter("all");
                }}>Show all threads</button>
              </>
            ) : <button onClick={() => workspaceStore.setActiveModal("new-thread")}>Start a new thread <kbd>n</kbd></button>}
          </div>
        )}
        {topRows.map((row, idx) => {
          const isCursor = active && idx === cursor;
          if (row.kind === "project") {
            const collapsed = !search.trim() && Boolean(collapsedProjects[row.project.id]);
            return (
              <div
                key={`proj-${row.project.id}`}
                data-sidebar-idx={idx}
                onClick={(e) => {
                  e.stopPropagation();
                  workspaceStore.setActivePane("sidebar");
                  workspaceStore.setSidebarCursor(idx);
                  workspaceStore.toggleProjectCollapsed(row.project.id);
                }}
                className={`group flex items-center gap-1.5 px-2 py-1 mt-1.5 first:mt-0 rounded text-[11px] font-mono uppercase tracking-wider cursor-pointer transition-colors ${
                  isCursor
                    ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-focus)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]/50"
                }`}
              >
                {collapsed ? (
                  <ChevronRight className="w-3 h-3 shrink-0" />
                ) : (
                  <ChevronDown className="w-3 h-3 shrink-0" />
                )}
                <FolderGit2 className="w-3 h-3 text-[var(--accent)] shrink-0" />
                <span className="truncate font-semibold">{row.project.title}</span>
                <span className="ml-auto text-[10px] opacity-70 group-hover:hidden">
                  {row.count}
                </span>
                <div
                  className="hidden ml-auto shrink-0 group-hover:flex [&>button]:p-1 [&>button:hover]:text-[var(--accent)]"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    title="Open workspace in editor"
                    onClick={() =>
                      void workspaceStore
                        .getBackend()
                        ?.openInEditor(row.project.workspaceRoot)
                        .catch((err) => workspaceStore.pushToast(String(err), "error"))
                    }
                  >
                    <ExternalLink size={12} />
                  </button>
                  <button
                    type="button"
                    title="New thread"
                    onClick={() => {
                      workspaceStore.setActivePane("sidebar");
                      workspaceStore.setSidebarCursor(idx);
                      workspaceStore.setActiveModal("new-thread");
                    }}
                  >
                    <Plus size={13} />
                  </button>
                </div>
              </div>
            );
          }
          if (row.kind === "thread") {
            const previous = topRows[idx - 1];
            const start = previous?.kind === "thread" && previous.section === "pinned" && row.section === "active";
            return (
              <React.Fragment key={row.thread.id}>
                {start && <div className="mx-2 my-2 border-t border-[var(--border)]" />}
                {renderThreadCard(row, idx)}
              </React.Fragment>
            );
          }
          return null;
        })}
      </div>

      {/* Bottom Docked Collapsible Shelves: Working & Settled (exact T3 Code default view) */}
      {bottomRows.length > 0 && (
        <div className="shrink-0 max-h-[45%] overflow-y-auto border-t border-[var(--border)] px-2 py-1.5 space-y-1 bg-[var(--bg-sidebar)]">
          {bottomRows.map((row, offset) => {
            const idx = firstShelfIdx + offset;
            const isCursor = active && idx === cursor;
            if (row.kind === "shelf") {
              return (
                <button
                  key={`shelf-${row.shelf}`}
                  type="button"
                  data-sidebar-idx={idx}
                  onClick={(e) => {
                    e.stopPropagation();
                    workspaceStore.setActivePane("sidebar");
                    workspaceStore.setSidebarCursor(idx);
                    workspaceStore.toggleSidebarShelf(row.shelf);
                  }}
                  className={`w-full flex items-center justify-between px-2 py-1.5 rounded-md text-[12px] font-medium transition-colors cursor-pointer ${
                    isCursor
                      ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-focus)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/50"
                  }`}
                >
                  <span>{row.label}</span>
                  <span className="flex items-center gap-1.5 font-mono text-[11px]">
                    <span>{row.count}</span>
                    {row.open ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </span>
                </button>
              );
            }
            if (row.kind === "thread") {
              return renderThreadCard(row, idx);
            }
            return null;
          })}
        </div>
      )}

      {/* Bottom Utility Bar — Settings/Connection, Branches, Add Project, Archived */}
      <div className="h-10 px-2.5 border-t border-[var(--border)] flex items-center gap-1 text-[var(--text-muted)] shrink-0">
        <button
          type="button"
          title="Connection & Settings (Space c)"
          onClick={(e) => {
            e.stopPropagation();
            workspaceStore.setActiveModal("connection");
          }}
          className="p-1.5 rounded-md hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
        >
          <Settings size={15} />
        </button>
        <button
          type="button"
          title="Git Branches (Space G)"
          onClick={(e) => {
            e.stopPropagation();
            workspaceStore.setActiveModal("git-branch");
          }}
          className="p-1.5 rounded-md hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
        >
          <GitBranch size={15} />
        </button>
        <button
          type="button"
          title="Add Project (Space P)"
          onClick={async (e) => {
            e.stopPropagation();
            const picked = await window.desktopBridge?.pickFolder?.().catch(() => null);
            if (picked) await workspaceStore.addProject(picked);
            else workspaceStore.setActiveModal("add-project");
          }}
          className="p-1.5 rounded-md hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
        >
          <FolderPlus size={15} />
        </button>
        <button
          type="button"
          title="Model & Options (Space m)"
          onClick={(e) => {
            e.stopPropagation();
            workspaceStore.setActiveModal("models");
          }}
          className="p-1.5 rounded-md hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
        >
          <SlidersHorizontal size={15} />
        </button>
        <button
          type="button"
          title={filter === "archived" ? "Back to active threads" : "View Archived threads (f)"}
          onClick={(e) => {
            e.stopPropagation();
            workspaceStore.setSidebarFilter(filter === "archived" ? "all" : "archived");
          }}
          className={`ml-auto px-2 py-1 rounded-md font-mono text-[10.5px] cursor-pointer transition-colors flex items-center gap-1 ${
            filter === "archived"
              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
              : "hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          }`}
        >
          <Archive size={13} />
          <span>Archive</span>
        </button>
        <button title="Hide sidebar (Space e)" className="p-1.5 rounded-md hover:bg-[var(--bg-hover)]"
          onClick={e => { e.stopPropagation(); workspaceStore.toggleSidebar(); }}>
          <PanelLeft size={15} />
        </button>
      </div>
    </aside>
  );
};
