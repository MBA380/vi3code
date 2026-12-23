import {projectGroupKey, type DevicePreferences} from "../state/preferences";
import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  Archive,
  BellOff,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Clock,
  ExternalLink,
  FolderGit2,
  FolderInput,
  FolderPlus,
  GitBranch,
  GitPullRequest,
  Laptop,
  Layers,
  ListFilter,
  Pencil,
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
  Tag,
  Trash2,
  Ungroup,
} from "lucide-react";
import { orderKeyForTimestamp, orderKeysBetween } from "../protocol/orderKeys";
import { getThreadGroupTint } from "../protocol/threadGroups";
import type { OlderSettledThreadsInfo, ProjectShell, ThreadGroup, ThreadShell } from "../protocol/types";
import { SIDEBAR_FILTERS, isThreadAttention, isThreadRunning, useWorkspaceSelector, workspaceStore } from "../state/store";
import { getProjectMonogram, isScratchProject, resolveModelDisplay } from "../utils/display";
import type { SidebarFilter, SidebarViewMode } from "../vim/types";
import { ProviderGlyph } from "./ProviderGlyph";
import { ThreadGroupBadgeIcon } from "./ThreadGroupBadgeIcon";

export type SidebarSection = "pinned" | "active" | "working" | "snoozed" | "settled" | "archived" | "tree";

export type SidebarRow =
  | { readonly kind: "project"; readonly project: ProjectShell; readonly count: number }
  | {
      readonly kind: "group";
      readonly groupKey: string;
      readonly group: ThreadGroup;
      readonly section: SidebarSection;
      readonly count: number;
      readonly collapsed: boolean;
      readonly hasVisibleMembers: boolean;
      readonly hasRunning: boolean;
      readonly hasAttention: boolean;
      readonly members: ReadonlyArray<ThreadShell>;
    }
  | {
      readonly kind: "shelf";
      readonly shelf: "working" | "snoozed" | "settled";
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
      readonly group?: ThreadGroup;
      readonly isLastInGroup?: boolean;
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

export function getThreadBackgroundCount(thread: ThreadShell): number {
  return Math.max(thread.pendingBackgroundTasks?.length ?? 0, thread.runningSubagentCount ?? 0);
}

export function isThreadWaitingOnChildren(thread: ThreadShell): boolean {
  return getThreadBackgroundCount(thread) > 0 && !thread.pendingRuntimeRequest;
}

/** Matches upstream `isThreadWorking` (`threadInbox.ts`): running and NOT waiting on user input/approval. */
export function isSidebarWorkingThread(thread: ThreadShell): boolean {
  if (thread.pendingRuntimeRequest) return false;
  if (isThreadWaitingOnChildren(thread)) return true;
  if (thread.status === "waiting") return false;
  return isThreadRunning(thread);
}

export function isThreadSnoozed(thread: ThreadShell, nowMs = Date.now()): boolean {
  if (!thread.snoozedUntil) return false;
  const until = Date.parse(thread.snoozedUntil);
  return Number.isFinite(until) && until > nowMs;
}

export function formatSnoozeRemaining(until: string, nowMs = Date.now()): string {
  const target = Date.parse(until);
  if (!Number.isFinite(target)) return "";
  const diffMs = target - nowMs;
  if (diffMs <= 0) return "now";
  const mins = Math.max(1, Math.ceil(diffMs / 60_000));
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.round(hrs / 24);
  if (days < 14) return `${days}d`;
  return `${Math.round(days / 7)}w`;
}

export function computeSnoozeUntil(preset: "1h" | "3h" | "tomorrow" | "1w", nowMs = Date.now()): string {
  if (preset === "1h") return new Date(nowMs + 3_600_000).toISOString();
  if (preset === "3h") return new Date(nowMs + 3 * 3_600_000).toISOString();
  if (preset === "1w") return new Date(nowMs + 7 * 86_400_000).toISOString();
  const d = new Date(nowMs);
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.toISOString();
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

export function effectiveActiveOrderKey(thread: ThreadShell): string {
  return thread.activeOrderKey ?? orderKeyForTimestamp(activeReturnMs(thread));
}

function comparePinned(a: ThreadShell, b: ThreadShell): number {
  const ak = a.pinOrderKey ?? null;
  const bk = b.pinOrderKey ?? null;
  if (ak !== null && bk !== null && ak !== bk) {
    return ak < bk ? -1 : 1;
  }
  if (ak !== null && bk === null) return -1;
  if (ak === null && bk !== null) return 1;
  return parseMs(b.pinnedAt) - parseMs(a.pinnedAt) || activeReturnMs(b) - activeReturnMs(a) || a.id.localeCompare(b.id);
}

function compareActiveReturn(a: ThreadShell, b: ThreadShell): number {
  const ak = effectiveActiveOrderKey(a);
  const bk = effectiveActiveOrderKey(b);
  if (ak !== bk) return ak < bk ? -1 : 1;
  return a.id.localeCompare(b.id);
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
  prefs: DevicePreferences = {},
  environmentId?: string,
  threadGroupsEnabled = false,
  collapsedGroups: Readonly<Record<string, boolean>> = {},
  activeThreadId: string | null = null,
  snoozedShelfOpen = false,
): { rows: SidebarRow[]; indexedThreads: ThreadShell[] } {
  const source = filter === "archived" ? archivedThreads : threads;
  const q = search.trim().toLowerCase();
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const nowMs = Date.now();

  const listed = source.filter((t) => {
    if (!isListedSidebarThread(t)) return false;
    if (filter === "active" && t.settledAt) return false;
    if (filter === "running" && !isSidebarWorkingThread(t)) return false;
    if (filter === "attention" && !isThreadAttention(t)) return false;
    if (filter === "snoozed" && !isThreadSnoozed(t, nowMs)) return false;
    if (q) {
      const projTitle = projectMap.get(t.projectId)?.title ?? "";
      const tagStr = (t.tags ?? []).join(" ");
      const hay = `${t.title} ${projTitle} ${t.branch ?? ""} ${t.modelSelection?.model ?? ""} ${tagStr}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Project Tree view (toggleable via `M` — still hides subagents cleanly)
  if (viewMode === "tree") {
    const sorted = [...listed].sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinnedAt)) - Number(Boolean(a.pinnedAt));
      if (pinDiff !== 0) return pinDiff;
      const settledDiff = Number(Boolean(a.settledAt)) - Number(Boolean(b.settledAt));
      if (settledDiff !== 0) return settledDiff;
      if (prefs.sidebarThreadSortOrder==="created_at") return parseMs(b.createdAt)-parseMs(a.createdAt);
      return activeReturnMs(b) - activeReturnMs(a);
    });
    const indexedThreads: ThreadShell[] = [];
    function quickIndex(thread: ThreadShell) {
      return indexedThreads.length < 9 ? indexedThreads.push(thread) : null;
    }
    const representatives = new Map<string,ProjectShell>();
    const keys = new Map<string,string>();
    for(const p of projects) {
      const key = projectGroupKey(p,prefs,environmentId);
      keys.set(p.id,key);
      if(!representatives.has(key) || p.repositoryIdentity?.rootPath===p.workspaceRoot) representatives.set(key,p);
    }
    const groups = new Map<string, ThreadShell[]>();
    for (const t of sorted) {
      const id = representatives.get(keys.get(t.projectId) ?? "")?.id ?? t.projectId;
      const group = groups.get(id) ?? [];
      group.push(t);
      groups.set(id, group);
    }
    const rows: SidebarRow[] = [];
    const ordered = [...representatives.values()];
    if (prefs.sidebarProjectSortOrder && prefs.sidebarProjectSortOrder !== "manual") {
      const timestamp = prefs.sidebarProjectSortOrder==="created_at" ? "createdAt" : "updatedAt";
      ordered.sort((a,b)=>Number(!!b.pinnedAt)-Number(!!a.pinnedAt) || parseMs(b[timestamp])-parseMs(a[timestamp]));
    }
    for (const project of ordered) {
      const group = groups.get(project.id) ?? [];
      if ((q || filter !== "all") && !group.length) continue;
      rows.push({ kind: "project", project, count: group.length });
      if (q || !collapsedProjects[project.id]) {
        for (const t of group) {
          rows.push({
            kind: "thread",
            thread: t,
            project: projectMap.get(t.projectId),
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
  if (filter === "archived" || filter === "running" || filter === "attention" || filter === "snoozed" || q) {
    const sorted = [...listed].sort(
      filter === "archived"
        ? compareSettled
        : filter === "running"
          ? compareWorkingSend
          : filter === "snoozed"
            ? (a, b) => parseMs(a.snoozedUntil) - parseMs(b.snoozedUntil) || a.id.localeCompare(b.id)
            : compareActiveReturn,
    );
    const indexedThreads = sorted.slice(0, 9);
    const indexById = new Map(indexedThreads.map((t, idx) => [t.id, idx + 1]));
    return {
      rows: sorted.map((t) => ({
        kind: "thread" as const,
        thread: t,
        project: projectMap.get(t.projectId),
        section:
          filter === "archived"
            ? "archived"
            : t.settledAt
              ? "settled"
              : isThreadSnoozed(t, nowMs)
                ? "snoozed"
                : isSidebarWorkingThread(t)
                  ? "working"
                  : "active",
        quickIndex: indexById.get(t.id) ?? null,
      })),
      indexedThreads,
    };
  }

  // Default T3 Code Sidebar Partitioning: Pinned -> Active (Inbox) -> Working shelf -> Snoozed shelf -> Settled shelf
  const pinned: ThreadShell[] = [];
  const active: ThreadShell[] = [];
  const working: ThreadShell[] = [];
  const snoozed: ThreadShell[] = [];
  const settled: ThreadShell[] = [];

  for (const t of listed) {
    if (t.settledAt) {
      settled.push(t);
    } else if (isThreadSnoozed(t, nowMs)) {
      snoozed.push(t);
    } else if (t.pinnedAt) {
      pinned.push(t);
    } else if (prefs.sidebarWorkingShelfEnabled !== false && isSidebarWorkingThread(t)) {
      working.push(t);
    } else {
      active.push(t);
    }
  }

  pinned.sort(comparePinned);
  active.sort(compareActiveReturn);
  working.sort(compareWorkingSend);
  snoozed.sort((a, b) => parseMs(a.snoozedUntil) - parseMs(b.snoozedUntil) || a.id.localeCompare(b.id));
  settled.sort(compareSettled);

  const indexedThreads: ThreadShell[] = [];
  function nextQuickIndex(thread: ThreadShell): number | null {
    return indexedThreads.length < 9 ? indexedThreads.push(thread) : null;
  }

  const rows: SidebarRow[] = [];

  function pushSectionThreads(sectionThreads: ThreadShell[], section: SidebarSection): void {
    if (!threadGroupsEnabled) {
      for (const t of sectionThreads) {
        rows.push({
          kind: "thread",
          thread: t,
          project: projectMap.get(t.projectId),
          section,
          quickIndex: nextQuickIndex(t),
        });
      }
      return;
    }

    // Group threads sharing a thread.group.id into contiguous outlines positioned at their first member
    const membersByGroupId = new Map<string, ThreadShell[]>();
    for (const t of sectionThreads) {
      const gid = t.group?.id;
      if (!gid) continue;
      const list = membersByGroupId.get(gid) ?? [];
      list.push(t);
      membersByGroupId.set(gid, list);
    }

    const emittedGroupIds = new Set<string>();
    for (const t of sectionThreads) {
      const gid = t.group?.id;
      if (!gid) {
        rows.push({
          kind: "thread",
          thread: t,
          project: projectMap.get(t.projectId),
          section,
          quickIndex: nextQuickIndex(t),
        });
        continue;
      }
      if (emittedGroupIds.has(gid)) continue;
      emittedGroupIds.add(gid);

      const members = membersByGroupId.get(gid) ?? [t];
      const icon = members.find((m) => m.group?.icon)?.group?.icon;
      const group: ThreadGroup = {
        id: gid,
        name: t.group!.name,
        ...(icon ? { icon } : {}),
      };
      const groupKey = `${section}:${gid}`;
      const collapsed = Boolean(collapsedGroups[groupKey]);
      const visibleMembers = collapsed
        ? members.filter((m) => m.id === activeThreadId)
        : members;

      rows.push({
        kind: "group",
        groupKey,
        group,
        section,
        count: members.length,
        collapsed,
        hasVisibleMembers: visibleMembers.length > 0,
        hasRunning: members.some((m) => isSidebarWorkingThread(m)),
        hasAttention: members.some((m) => isThreadAttention(m)),
        members,
      });

      visibleMembers.forEach((member, idx) => {
        rows.push({
          kind: "thread",
          thread: member,
          project: projectMap.get(member.projectId),
          section,
          quickIndex: nextQuickIndex(member),
          group,
          isLastInGroup: idx === visibleMembers.length - 1,
        });
      });
    }
  }

  pushSectionThreads(pinned, "pinned");
  pushSectionThreads(active, "active");

  if (working.length > 0) {
    rows.push({
      kind: "shelf",
      shelf: "working",
      label: "Working",
      count: working.length,
      open: workingShelfOpen,
    });
    if (workingShelfOpen) {
      pushSectionThreads(working, "working");
    }
  }

  if (snoozed.length > 0) {
    rows.push({
      kind: "shelf",
      shelf: "snoozed",
      label: "Snoozed",
      count: snoozed.length,
      open: snoozedShelfOpen,
    });
    if (snoozedShelfOpen) {
      pushSectionThreads(snoozed, "snoozed");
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
      pushSectionThreads(settled, "settled");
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

const WorkingElapsed: React.FC<{ readonly thread: ThreadShell }> = ({ thread }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setNow(Date.now());
    };
    const interval = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return <>{formatWorkingElapsed(thread, now)}</>;
};

function formatWaitingElapsed(thread: ThreadShell, nowMs: number): string {
  const start =
    parseMs(thread.pendingBackgroundTasks?.[0]?.startedAt) ||
    parseMs(thread.activityRunStartedAt) ||
    parseMs(thread.latestRunStartedAt) ||
    parseMs(thread.latestRunRequestedAt) ||
    parseMs(thread.updatedAt);
  if (!start) return "…";
  return formatRelativeAge(start, nowMs) || "1s";
}

const WaitingElapsed: React.FC<{ readonly thread: ThreadShell }> = ({ thread }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setNow(Date.now());
    };
    const interval = setInterval(tick, 10_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return <>{formatWaitingElapsed(thread, now)}</>;
};

function projectMonogram(project: ProjectShell | undefined): {
  letters: string;
  title: string;
  isScratch: boolean;
  style?: React.CSSProperties;
} {
  if (isScratchProject(project)) {
    return { letters: "", title: "No project", isScratch: true };
  }
  const title = project!.title.trim();
  const mono = getProjectMonogram(project);
  return {
    letters: mono.initials,
    title,
    isScratch: false,
    style: { backgroundColor: mono.bg, color: mono.fg, borderColor: mono.border },
  };
}

const filterLabels: Record<SidebarFilter, string> = {
  all: "All threads", active: "Active", running: "Working", attention: "Needs attention", snoozed: "Snoozed", archived: "Archived",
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
  readonly threadGroupsEnabled?: boolean;
  readonly groupTintEnabled?: boolean;
  readonly olderSettled?: OlderSettledThreadsInfo | null;
  readonly loadingOlderSettled?: boolean;
  readonly onToggleSnoozedShelf?: () => void;
}

type SidebarContextMenuState =
  | { readonly kind: "threads"; readonly threads: ReadonlyArray<ThreadShell>; readonly x: number; readonly y: number }
  | { readonly kind: "group"; readonly group: ThreadGroup; readonly x: number; readonly y: number }
  | null;

interface SidebarDragState {
  readonly kind: "threads" | "group";
  readonly threadIds: ReadonlyArray<string>;
  readonly sourceSection: SidebarSection;
  readonly sourceGroupId?: string;
}

type SidebarDropTarget =
  | {
      readonly kind: "row";
      readonly rowIndex: number;
      readonly edge: "before" | "after";
      readonly targetSection: "pinned" | "active";
      readonly targetThreadId: string;
      readonly targetGroup?: ThreadGroup | null;
    }
  | {
      readonly kind: "group";
      readonly groupKey: string;
      readonly group: ThreadGroup;
      readonly section: "pinned" | "active";
      readonly firstMemberId: string | null;
    }
  | { readonly kind: "settled" }
  | null;

export const Sidebar: React.FC<SidebarProps> = React.memo(({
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
  threadGroupsEnabled = false,
  groupTintEnabled = false,
  olderSettled = null,
  loadingOlderSettled = false,
  onToggleSnoozedShelf,
}) => {
  const providers = useWorkspaceSelector((s) => s.serverConfig?.providers);
  const remainingOlderSettled = (olderSettled?.counts ?? []).reduce((sum, c) => sum + c.count, 0);
  const asideRef = React.useRef<HTMLElement | null>(null);
  const contextMenuRef = React.useRef<HTMLDivElement | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [contextMenu, setContextMenu] = useState<SidebarContextMenuState>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlyArray<string>>([]);
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const [dragState, setDragState] = useState<SidebarDragState | null>(null);
  const [dropTarget, setDropTarget] = useState<SidebarDropTarget>(null);
  const dragRef = React.useRef<SidebarDragState | null>(null);
  const dropTargetRef = React.useRef<SidebarDropTarget>(null);

  const updateDragState = (next: SidebarDragState | null) => {
    dragRef.current = next;
    setDragState(next);
  };
  const updateDropTarget = (
    next: SidebarDropTarget | ((cur: SidebarDropTarget) => SidebarDropTarget),
  ) => {
    const value = typeof next === "function" ? next(dropTargetRef.current) : next;
    dropTargetRef.current = value;
    setDropTarget(value);
  };

  const visibleThreadRows = React.useMemo(
    () => rows.filter((r): r is Extract<SidebarRow, { kind: "thread" }> => r.kind === "thread"),
    [rows],
  );
  const selectedSet = React.useMemo(() => new Set(selectedIds), [selectedIds]);
  const canDragReorder =
    viewMode === "activity" && !search.trim() && (filter === "all" || filter === "active");

  // Drop stale selections when threads disappear or filter changes
  useEffect(() => {
    if (selectedIds.length === 0) return;
    const visibleIds = new Set(visibleThreadRows.map((r) => r.thread.id));
    const next = selectedIds.filter((id) => visibleIds.has(id));
    if (next.length !== selectedIds.length) setSelectedIds(next);
  }, [visibleThreadRows, selectedIds]);

  // Esc clears multi-selection only when no modal/context menu/insert mode handled it
  useEffect(() => {
    if (selectedIds.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !contextMenu &&
        workspaceStore.getState().activeModal === null &&
        workspaceStore.getState().vimMode === "NORMAL"
      ) {
        setSelectedIds([]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedIds.length, contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "j" || e.key === "k") {
        const menu = contextMenuRef.current;
        if (!menu) return;
        const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'));
        if (items.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const pos = items.indexOf(document.activeElement as HTMLElement);
        const down = e.key === "ArrowDown" || e.key === "j";
        const nextIdx =
          pos < 0
            ? down
              ? 0
              : items.length - 1
            : (pos + (down ? 1 : -1) + items.length) % items.length;
        items[nextIdx]?.focus();
      }
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
    };
  }, [contextMenu]);

  React.useLayoutEffect(() => {
    if (!contextMenu) return;
    const el = contextMenuRef.current;
    if (!el) return;
    const left = Math.max(8, Math.min(contextMenu.x, window.innerWidth - el.offsetWidth - 8));
    const top = Math.max(8, Math.min(contextMenu.y, window.innerHeight - el.offsetHeight - 8));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }, [contextMenu]);

  const executeDrop = (drag: SidebarDragState, target: Exclude<SidebarDropTarget, null>) => {
    updateDragState(null);
    updateDropTarget(null);
    const dragIdSet = new Set(drag.threadIds);
    // Dropping a dragged group or multi-selection onto one of its own members is a no-op.
    if (target.kind === "row" && dragIdSet.has(target.targetThreadId)) return;

    if (target.kind === "settled") {
      void workspaceStore.moveThreads({
        threadIds: drag.threadIds,
        targetSection: "settled",
        beforeOrderKey: null,
        afterOrderKey: null,
      });
      setSelectedIds([]);
      return;
    }

    const section: "pinned" | "active" =
      target.kind === "group" ? target.section : target.targetSection;
    // Include hidden members of collapsed groups so drops near/onto a collapsed group keep exact section ordering.
    const remaining: ThreadShell[] = [];
    const seenIds = new Set<string>();
    for (const r of rows) {
      if (r.kind === "group" && r.section === section) {
        for (const m of r.members) {
          if (dragIdSet.has(m.id) || seenIds.has(m.id)) continue;
          seenIds.add(m.id);
          remaining.push(m);
        }
      } else if (r.kind === "thread" && r.section === section) {
        if (dragIdSet.has(r.thread.id) || seenIds.has(r.thread.id)) continue;
        seenIds.add(r.thread.id);
        remaining.push(r.thread);
      }
    }

    // Ensure deterministic keys in pinned section when some pinned threads lack pinOrderKey
    let backfillKeys: Array<{ threadId: string; orderKey: string }> | undefined;
    const keyMap = new Map<string, string>();
    if (section === "pinned") {
      const missing = remaining.some((t) => !t.pinOrderKey);
      if (missing && remaining.length > 0) {
        const fresh = orderKeysBetween(null, null, remaining.length);
        backfillKeys = remaining.map((t, i) => ({ threadId: t.id, orderKey: fresh[i]! }));
        remaining.forEach((t, i) => keyMap.set(t.id, fresh[i]!));
      } else {
        remaining.forEach((t) => keyMap.set(t.id, t.pinOrderKey!));
      }
    } else {
      remaining.forEach((t) => keyMap.set(t.id, effectiveActiveOrderKey(t)));
    }

    let insertIdx = remaining.length;
    let targetGroup: ThreadGroup | null | undefined = undefined;

    if (target.kind === "group") {
      if (drag.kind === "group" && drag.sourceGroupId === target.group.id) return;
      const firstIdx = target.firstMemberId
        ? remaining.findIndex((t) => t.id === target.firstMemberId)
        : -1;
      insertIdx = firstIdx >= 0 ? firstIdx : 0;
      targetGroup = drag.kind === "group" ? undefined : target.group;
    } else {
      const anchorIdx = remaining.findIndex((t) => t.id === target.targetThreadId);
      if (anchorIdx >= 0) {
        insertIdx = target.edge === "before" ? anchorIdx : anchorIdx + 1;
      } else if (target.edge === "before") {
        insertIdx = 0;
      }
      if (drag.kind !== "group" && threadGroupsEnabled) {
        targetGroup = target.targetGroup ?? null;
      }
    }

    const beforeOrderKey = insertIdx > 0 ? (keyMap.get(remaining[insertIdx - 1]!.id) ?? null) : null;
    const afterOrderKey =
      insertIdx < remaining.length ? (keyMap.get(remaining[insertIdx]!.id) ?? null) : null;

    void workspaceStore.moveThreads({
      threadIds: drag.threadIds,
      targetSection: section,
      beforeOrderKey,
      afterOrderKey,
      ...(targetGroup !== undefined ? { targetGroup } : {}),
      ...(backfillKeys ? { backfillKeys } : {}),
    });
    setSelectedIds([]);
  };

  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setNowMs(Date.now());
    };
    const interval = setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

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

  const renderGroupHeader = (
    row: Extract<SidebarRow, { kind: "group" }>,
    index: number,
  ) => {
    const isCursor = active && index === cursor;
    const tint = groupTintEnabled ? getThreadGroupTint(row.group) : undefined;
    const rounded = row.hasVisibleMembers ? "rounded-t-xl" : "rounded-xl";
    const groupDraggable = canDragReorder && (row.section === "pinned" || row.section === "active");
    const isDropIntoGroup = dropTarget?.kind === "group" && dropTarget.groupKey === row.groupKey;
    const isDropBeforeGroup =
      dropTarget?.kind === "row" && dropTarget.rowIndex === index && dropTarget.edge === "before";

    return (
      <div
        key={`grp-${row.groupKey}`}
        data-sidebar-idx={index}
        data-sidebar-group={row.group.id}
        draggable={groupDraggable}
        onDragStart={(e) => {
          if (!groupDraggable) return;
          e.stopPropagation();
          const ids = row.members.map((m) => m.id);
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", ids.join(","));
          updateDragState({
            kind: "group",
            threadIds: ids,
            sourceSection: row.section,
            sourceGroupId: row.group.id,
          });
        }}
        onDragOver={(e) => {
          if (!dragRef.current || (row.section !== "pinned" && row.section !== "active")) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "move";
          const rect = e.currentTarget.getBoundingClientRect();
          const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
          const firstMemberId = row.members[0]?.id ?? null;
          if (relY < 0.25 && firstMemberId) {
            updateDropTarget({
              kind: "row",
              rowIndex: index,
              edge: "before",
              targetSection: row.section,
              targetThreadId: firstMemberId,
              targetGroup: null,
            });
          } else {
            updateDropTarget({
              kind: "group",
              groupKey: row.groupKey,
              group: row.group,
              section: row.section,
              firstMemberId,
            });
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            updateDropTarget((cur) =>
              (cur?.kind === "group" && cur.groupKey === row.groupKey) ||
              (cur?.kind === "row" && cur.rowIndex === index)
                ? null
                : cur,
            );
          }
        }}
        onDrop={(e) => {
          const activeDrag = dragRef.current;
          const activeTarget = dropTargetRef.current;
          if (!activeDrag || !activeTarget) return;
          e.preventDefault();
          e.stopPropagation();
          executeDrop(activeDrag, activeTarget);
        }}
        onDragEnd={() => {
          updateDragState(null);
          updateDropTarget(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          workspaceStore.setActivePane("sidebar");
          workspaceStore.setSidebarCursor(index);
          workspaceStore.toggleGroupCollapsed(row.groupKey);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setContextMenu({ kind: "group", group: row.group, x: e.clientX, y: e.clientY });
        }}
        style={
          tint
            ? {
                backgroundColor: isCursor ? undefined : tint.tintBg,
                borderLeftColor: tint.hex,
              }
            : undefined
        }
        className={`group/grp relative flex items-center gap-1.5 px-2.5 h-8 mt-1.5 first:mt-0 cursor-pointer transition-colors ${rounded} ${
          row.hasVisibleMembers ? "!mb-0" : ""
        } ${
          tint ? "border-l-2" : ""
        } ${
          isDropIntoGroup
            ? "ring-2 ring-[var(--accent)] bg-[var(--accent-soft)]"
            : isCursor
              ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-focus)]"
              : tint
                ? "text-[var(--text-primary)] hover:brightness-110"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/60"
        }`}
      >
        {isDropBeforeGroup && (
          <div className="pointer-events-none absolute -top-0.5 inset-x-1 h-0.5 rounded-full bg-[var(--accent)] z-20" />
        )}
        {row.collapsed ? (
          <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-75" />
        ) : (
          <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
        )}
        <ThreadGroupBadgeIcon icon={row.group.icon} size={14} />
        <span className="truncate text-[12.5px] font-semibold flex-1">{row.group.name}</span>

        <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px] text-[var(--text-muted)] group-hover/grp:hidden">
          {row.collapsed && row.hasRunning && (
            <LoaderCircle className="w-3 h-3 animate-spin text-[var(--accent)]" />
          )}
          {row.collapsed && !row.hasRunning && row.hasAttention && (
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
          )}
          <span>{row.count}</span>
        </div>

        <div
          className="hidden group-hover/grp:flex items-center gap-0.5 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            title={`New thread in "${row.group.name}"`}
            onClick={() => workspaceStore.openNewThreadInGroup(row.group)}
            className="p-1 rounded-md text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Plus size={13} />
          </button>
          <button
            type="button"
            title={`Edit group "${row.group.name}"`}
            onClick={() =>
              workspaceStore.openThreadGroupModal({ mode: "edit", group: row.group })
            }
            className="p-1 rounded-md text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Pencil size={12} />
          </button>
        </div>
      </div>
    );
  };

  const renderThreadCard = (
    row: Extract<SidebarRow, { kind: "thread" }>,
    index: number,
  ) => {
    const { thread, quickIndex, section, group, isLastInGroup } = row;
    const isCursor = active && index === cursor;
    const isPrimary = thread.id === primaryThreadId;
    const isSecondary = thread.id === secondaryThreadId;
    const working = isSidebarWorkingThread(thread);
    const bgCount = getThreadBackgroundCount(thread);
    const waitingOnChildren = bgCount > 0 && !thread.pendingRuntimeRequest;
    const waiting = Boolean(thread.pendingRuntimeRequest || (thread.status === "waiting" && !waitingOnChildren));
    const attention = isThreadAttention(thread);
    const snoozed = isThreadSnoozed(thread, nowMs);
    const settled = Boolean(thread.settledAt);
    const tags = thread.tags ?? [];
    const mono = projectMonogram(row.project);
    const modelDisplay = thread.modelSelection
      ? resolveModelDisplay(thread.modelSelection, providers)
      : null;
    const pr = thread.linkedPullRequest ?? thread.branchPullRequest;
    const ageMs = settled ? settledTimestampMs(thread) : activeReturnMs(thread);
    const ageText = formatRelativeAge(ageMs, nowMs);
    const tint = group && groupTintEnabled ? getThreadGroupTint(group) : undefined;
    const inGroup = Boolean(group);
    const isSelected = selectedSet.has(thread.id);
    const isDragging = Boolean(dragState?.threadIds.includes(thread.id));
    const cardDraggable =
      canDragReorder && (section === "pinned" || section === "active" || section === "settled");
    const dropEdge =
      dropTarget?.kind === "row" && dropTarget.rowIndex === index ? dropTarget.edge : null;

    return (
      <div
        key={thread.id}
        data-sidebar-idx={index}
        data-sidebar-thread={thread.id}
        data-sidebar-grouped={inGroup ? group!.id : undefined}
        data-sidebar-selected={isSelected ? "true" : undefined}
        title={thread.title}
        draggable={cardDraggable}
        onDragStart={(e) => {
          if (!cardDraggable) return;
          e.stopPropagation();
          const draggedIds =
            selectedSet.has(thread.id) && selectedIds.length > 1
              ? visibleThreadRows
                  .map((r) => r.thread.id)
                  .filter((id) => selectedSet.has(id))
              : [thread.id];
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", draggedIds.join(","));
          updateDragState({
            kind: "threads",
            threadIds: draggedIds,
            sourceSection: section,
            sourceGroupId: group?.id,
          });
        }}
        onDragOver={(e) => {
          if (!dragRef.current) return;
          if (section !== "pinned" && section !== "active" && section !== "settled") return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "move";
          if (section === "settled") {
            updateDropTarget({ kind: "settled" });
            return;
          }
          const rect = e.currentTarget.getBoundingClientRect();
          const edge: "before" | "after" =
            e.clientY - rect.top < rect.height / 2 ? "before" : "after";
          updateDropTarget({
            kind: "row",
            rowIndex: index,
            edge,
            targetSection: section,
            targetThreadId: thread.id,
            targetGroup: group ?? null,
          });
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            updateDropTarget((cur) =>
              cur?.kind === "row" && cur.rowIndex === index ? null : cur,
            );
          }
        }}
        onDrop={(e) => {
          const activeDrag = dragRef.current;
          const activeTarget = dropTargetRef.current;
          if (!activeDrag || !activeTarget) return;
          e.preventDefault();
          e.stopPropagation();
          executeDrop(activeDrag, activeTarget);
        }}
        onDragEnd={() => {
          updateDragState(null);
          updateDropTarget(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          workspaceStore.setActivePane("sidebar");
          workspaceStore.setSidebarCursor(index);

          if (e.shiftKey) {
            // Range multi-select (matches T3 Code — never opens split view)
            const clickedPos = visibleThreadRows.findIndex((r) => r.thread.id === thread.id);
            const anchorId = selectionAnchorId ?? primaryThreadId ?? thread.id;
            const anchorPos = visibleThreadRows.findIndex((r) => r.thread.id === anchorId);
            if (clickedPos >= 0) {
              const start = anchorPos >= 0 ? Math.min(anchorPos, clickedPos) : clickedPos;
              const end = anchorPos >= 0 ? Math.max(anchorPos, clickedPos) : clickedPos;
              const rangeIds = visibleThreadRows.slice(start, end + 1).map((r) => r.thread.id);
              setSelectedIds(rangeIds);
              if (!selectionAnchorId) setSelectionAnchorId(anchorId);
            }
            return;
          }

          if (e.ctrlKey || e.metaKey) {
            // Toggle individual thread in multi-selection
            setSelectedIds((prev) =>
              prev.includes(thread.id)
                ? prev.filter((id) => id !== thread.id)
                : [...prev, thread.id],
            );
            setSelectionAnchorId(thread.id);
            return;
          }

          setSelectedIds([]);
          setSelectionAnchorId(thread.id);
          workspaceStore.openThread(thread.id, { focus: overlay });
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (e.shiftKey || e.ctrlKey || e.metaKey) return;
          workspaceStore.openThread(thread.id, { focus: true });
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          workspaceStore.setActivePane("sidebar");
          workspaceStore.setSidebarCursor(index);
          const batch =
            selectedSet.has(thread.id) && selectedIds.length > 1
              ? visibleThreadRows
                  .map((r) => r.thread)
                  .filter((t) => selectedSet.has(t.id))
              : [thread];
          if (batch.length === 1 && selectedIds.length > 0 && !selectedSet.has(thread.id)) {
            setSelectedIds([]);
          }
          setContextMenu({ kind: "threads", threads: batch, x: e.clientX, y: e.clientY });
        }}
        style={
          tint
            ? {
                backgroundColor:
                  isSelected || isCursor || isPrimary || isSecondary ? undefined : tint.tintBg,
                borderLeftColor: tint.hex,
              }
            : undefined
        }
        className={`group relative transition-colors cursor-pointer ${
          isDragging ? "opacity-45" : ""
        } ${
          inGroup
            ? tint
              ? `!mt-0 ${isLastInGroup ? "rounded-b-xl" : "!mb-0 rounded-none"} pl-4 pr-3 py-2 border-l-2`
              : `!mt-0.5 ${isLastInGroup ? "" : "!mb-0"} ml-2.5 pl-3 pr-2.5 py-2 border-l border-[var(--border)] rounded-r-xl`
            : "rounded-xl px-3 py-2.5"
        } ${
          isSelected
            ? "bg-[var(--accent-soft)] ring-1 ring-[var(--accent)]"
            : isCursor
              ? "bg-[var(--bg-active)] ring-1 ring-[var(--border-focus)]"
              : isPrimary || isSecondary
                ? tint
                  ? "bg-[var(--bg-elevated)]/90 ring-1 ring-inset ring-[var(--border)]"
                  : "bg-[var(--bg-elevated)]"
                : tint
                  ? "hover:brightness-110"
                  : "hover:bg-[var(--bg-hover)]/70"
        }`}
      >
        {dropEdge === "before" && (
          <div className="pointer-events-none absolute -top-0.5 inset-x-1 h-0.5 rounded-full bg-[var(--accent)] z-20" />
        )}
        {dropEdge === "after" && (
          <div className="pointer-events-none absolute -bottom-0.5 inset-x-1 h-0.5 rounded-full bg-[var(--accent)] z-20" />
        )}
        {/* Row 1: Project Monogram + Pin + Project Name | Working timer / Relative Age */}
        <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
          {mono.isScratch ? (
            <span className="w-4 h-4 rounded border border-dashed border-[var(--text-muted)]/50 inline-block shrink-0" />
          ) : (
            <span
              style={mono.style}
              className="w-4 h-4 rounded border text-[9px] font-mono font-bold inline-flex items-center justify-center shrink-0"
            >
              {mono.letters}
            </span>
          )}
          {thread.pinnedAt && <Pin className="w-3 h-3 text-[var(--text-muted)] shrink-0" />}
          <span className="truncate">{mono.title}</span>

          <div className="ml-auto flex items-center gap-1.5 shrink-0 font-mono text-[11px]">
            {snoozed ? (
              <span className="inline-flex items-center gap-1 text-[var(--amber)]">
                <Clock className="w-3 h-3 shrink-0" />
                <span>{formatSnoozeRemaining(thread.snoozedUntil!, nowMs)}</span>
                <button
                  type="button"
                  title="Wake thread"
                  onClick={(e) => {
                    e.stopPropagation();
                    void workspaceStore.unsnoozeThread(thread.id);
                  }}
                  className="px-1 py-0 rounded bg-[var(--bg-status)] border border-[var(--border)] text-[10px] text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
                >
                  Wake
                </button>
              </span>
            ) : waitingOnChildren ? (
              <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                <CircleDashed size={12} aria-label="Waiting on subagents" className="shrink-0" />
                <span>Waiting <WaitingElapsed thread={thread} /></span>
              </span>
            ) : working ? (
              <span className="inline-flex items-center gap-1 text-[var(--accent)]">
                <LoaderCircle aria-label="Working" className="w-3 h-3 animate-spin shrink-0" />
                <span><span className="hidden xl:inline">Working </span><WorkingElapsed thread={thread} /></span>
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

        {/* Optional Tags Row */}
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
          <div className="ml-auto flex items-center gap-1.5 shrink-0">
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
            {bgCount > 0 && (
              <span
                title={`${bgCount} running background ${bgCount === 1 ? "task" : "tasks"}`}
                className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-[var(--bg-status)] border border-[var(--border)] text-[10px] font-mono text-[var(--text-secondary)]"
              >
                <Bot size={11} className="shrink-0 opacity-85" />
                <span>{bgCount}</span>
              </span>
            )}
            {modelDisplay && (
              <span title={modelDisplay.modelLabel} className="inline-flex items-center shrink-0 opacity-85">
                <ProviderGlyph
                  providerId={modelDisplay.providerId}
                  driverKind={modelDisplay.driverKind}
                  label={modelDisplay.providerLabel}
                  size={12}
                />
              </span>
            )}
            {section === "settled" && (
              <CheckCircle2 className="w-3 h-3 text-[var(--text-muted)]/70" />
            )}
          </div>
        </div>

        {/* Hover quick actions */}
        <div className="opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto absolute right-2 bottom-1.5 flex items-center gap-1 rounded-md bg-[var(--bg-elevated)]/95 p-0.5 transition-opacity">
          {threadGroupsEnabled && (
            <button
              type="button"
              title={thread.group ? `Move to group… (Space T / m)` : `Add to group… (Space T / m)`}
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.openThreadGroupModal({ mode: "assign", threadId: thread.id });
              }}
              className="p-1 rounded-md bg-[var(--bg-status)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
            >
              <Layers size={11} />
            </button>
          )}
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
          {thread.archivedAt && (
            <button
              type="button"
              title="Delete thread…"
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.requestDeleteThread(thread.id);
              }}
              className="p-1 rounded-md bg-[var(--bg-status)] border border-[var(--border)] text-[var(--red)]/85 hover:text-[var(--red)] hover:bg-[var(--red-soft)] cursor-pointer"
            >
              <Trash2 size={11} />
            </button>
          )}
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
      data-pane="sidebar"
      data-active={active ? "true" : "false"}
      onClick={() => workspaceStore.setActivePane("sidebar")}
      className={`${
        overlay
          ? "absolute inset-y-0 z-30 shadow-2xl left-0 w-[min(86vw,320px)]"
          : "w-[244px] xl:w-[280px] max-w-[42vw]"
      } shrink-0 flex flex-col bg-[var(--bg-sidebar)] border-r transition-colors select-none ${
        active ? "border-r-[var(--border-focus)]/70" : "border-r-[var(--border)]"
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
      {selectedIds.length > 0 && (
        <div
          data-sidebar-selection-bar="true"
          className="mx-3 mt-1.5 flex items-center gap-1.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 py-1 text-[11.5px] text-[var(--text-primary)]"
        >
          <span className="font-mono font-medium text-[var(--accent)]">
            {selectedIds.length} selected
          </span>
          {threadGroupsEnabled && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.openThreadGroupModal({ mode: "assign", threadIds: selectedIds });
              }}
              className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium bg-[var(--bg-panel)] border border-[var(--border)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
            >
              <Layers size={11} />
              <span>Group</span>
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedIds([]);
            }}
            className={`${threadGroupsEnabled ? "" : "ml-auto "}text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer`}
          >
            Clear
          </button>
        </div>
      )}

      {/* Main Scrollable Top Area: Pinned + Active (Inbox) Threads (or Project Tree / Archived) */}
      <div data-scroll-pane="sidebar" className="flex-1 min-h-0 overflow-y-auto px-2 py-2 space-y-1">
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
          if (row.kind === "group") {
            const previous = topRows[idx - 1];
            const start =
              previous &&
              (previous.kind === "thread" || previous.kind === "group") &&
              previous.section === "pinned" &&
              row.section === "active";
            return (
              <React.Fragment key={`grp-wrap-${row.groupKey}`}>
                {start && <div className="mx-2 my-2 border-t border-[var(--border)]" />}
                {renderGroupHeader(row, idx)}
              </React.Fragment>
            );
          }
          if (row.kind === "thread") {
            const previous = topRows[idx - 1];
            const start =
              previous &&
              (previous.kind === "thread" || previous.kind === "group") &&
              previous.section === "pinned" &&
              row.section === "active";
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
              const isSettledDrop = row.shelf === "settled" && dropTarget?.kind === "settled";
              return (
                <button
                  key={`shelf-${row.shelf}`}
                  type="button"
                  data-sidebar-idx={idx}
                  onDragOver={(e) => {
                    if (!dragRef.current || row.shelf !== "settled") return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = "move";
                    updateDropTarget({ kind: "settled" });
                  }}
                  onDragLeave={(e) => {
                    if (row.shelf === "settled" && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      updateDropTarget((cur) => (cur?.kind === "settled" ? null : cur));
                    }
                  }}
                  onDrop={(e) => {
                    const activeDrag = dragRef.current;
                    if (!activeDrag || row.shelf !== "settled") return;
                    e.preventDefault();
                    e.stopPropagation();
                    executeDrop(activeDrag, { kind: "settled" });
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    workspaceStore.setActivePane("sidebar");
                    workspaceStore.setSidebarCursor(idx);
                    if (row.shelf === "snoozed") onToggleSnoozedShelf?.();
                    else workspaceStore.toggleSidebarShelf(row.shelf);
                  }}
                  className={`w-full flex items-center justify-between px-2 py-1.5 rounded-md text-[12px] font-medium transition-colors cursor-pointer ${
                    isSettledDrop
                      ? "bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]"
                      : isCursor
                        ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-focus)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/50"
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {row.shelf === "snoozed" && <BellOff className="w-3.5 h-3.5 shrink-0 opacity-75" />}
                    <span>{row.label}</span>
                  </span>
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
            if (row.kind === "group") {
              return renderGroupHeader(row, idx);
            }
            if (row.kind === "thread") {
              return renderThreadCard(row, idx);
            }
            return null;
          })}
          {remainingOlderSettled > 0 &&
            bottomRows.some((r) => r.kind === "shelf" && r.shelf === "settled" && r.open) && (
              <button
                type="button"
                disabled={loadingOlderSettled}
                onClick={(e) => {
                  e.stopPropagation();
                  void workspaceStore.loadOlderSettledThreads();
                }}
                className="w-full mt-1 px-2.5 py-1.5 rounded-md border border-dashed border-[var(--border)] text-[11px] font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-focus)] hover:bg-[var(--bg-hover)]/50 disabled:opacity-60 disabled:cursor-wait cursor-pointer transition-colors"
              >
                {loadingOlderSettled
                  ? "Loading…"
                  : `Load older settled (${remainingOlderSettled} more)`}
              </button>
            )}
        </div>
      )}

      {/* Bottom Utility Bar — Settings/Connection, Branches, Add Project, Archived */}
      <div className="h-10 min-w-0 overflow-hidden px-1.5 xl:px-2.5 border-t border-[var(--border)] flex items-center gap-0.5 xl:gap-1 text-[var(--text-muted)] shrink-0">
        <button
          type="button"
          title="Settings (Space ,)"
          onClick={(e) => {
            e.stopPropagation();
            workspaceStore.setActiveModal("settings");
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
          onClick={(e) => {
            e.stopPropagation();
            workspaceStore.setActiveModal("add-project");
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
          className={`ml-auto shrink-0 px-1.5 xl:px-2 py-1 rounded-md font-mono text-[10.5px] cursor-pointer transition-colors flex items-center gap-1 ${
            filter === "archived"
              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
              : "hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          }`}
        >
          <Archive size={13} />
          <span className="hidden xl:inline">Archive</span>
        </button>
        <button title="Hide sidebar (Space e)" className="shrink-0 p-1.5 rounded-md hover:bg-[var(--bg-hover)]"
          onClick={e => { e.stopPropagation(); workspaceStore.toggleSidebar(); }}>
          <PanelLeft size={15} />
        </button>
      </div>

      {contextMenu &&
        createPortal(
          <div
            ref={contextMenuRef}
            role="menu"
            className="fixed z-[130] w-56 max-h-[calc(100dvh-16px)] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-primary)] shadow-2xl p-1 text-[12.5px]"
            style={{
              left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 232)),
              top: Math.max(8, Math.min(contextMenu.y, window.innerHeight - 380)),
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {contextMenu.kind === "threads" ? (() => {
              const targets = contextMenu.threads;
              const multi = targets.length > 1;
              const single = targets[0]!;
              const anyGrouped = targets.some((t) => Boolean(t.group));
              const allPinned = targets.every((t) => Boolean(t.pinnedAt));
              const allSettled = targets.every((t) => Boolean(t.settledAt));
              const allArchived = targets.every((t) => Boolean(t.archivedAt));
              const ids = targets.map((t) => t.id);
              const suffix = multi ? ` (${targets.length})` : "";
              return (
              <>
                {threadGroupsEnabled && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                      onClick={() => {
                        setContextMenu(null);
                        workspaceStore.openThreadGroupModal({ mode: "assign", threadIds: ids });
                        if (multi) setSelectedIds([]);
                      }}
                    >
                      <Layers size={13} className="text-[var(--accent)]" />
                      <span>
                        {multi
                          ? `Add ${targets.length} threads to group…`
                          : single.group
                            ? "Move to group…"
                            : "Add to group…"}
                      </span>
                    </button>
                    {anyGrouped && (
                      <button
                        type="button"
                        role="menuitem"
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                        onClick={() => {
                          setContextMenu(null);
                          void workspaceStore.setThreadsGroup(ids, null);
                          if (multi) setSelectedIds([]);
                        }}
                      >
                        <Ungroup size={13} className="text-[var(--text-muted)]" />
                        <span>Remove from group{suffix}</span>
                      </button>
                    )}
                    <div className="my-1 border-t border-[var(--border)]" />
                  </>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                  onClick={() => {
                    setContextMenu(null);
                    void Promise.all(
                      targets.map((t) =>
                        workspaceStore.updateThread(t.id, { type: "pin", pinned: !allPinned }),
                      ),
                    );
                    if (multi) setSelectedIds([]);
                  }}
                >
                  <Pin size={13} className="text-[var(--text-muted)]" />
                  <span>{allPinned ? "Unpin" : "Pin"}{suffix}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                  onClick={() => {
                    setContextMenu(null);
                    void Promise.all(
                      targets.map((t) =>
                        workspaceStore.updateThread(t.id, { type: "settle", settled: !allSettled }),
                      ),
                    );
                    if (multi) setSelectedIds([]);
                  }}
                >
                  <CheckCircle2 size={13} className="text-[var(--text-muted)]" />
                  <span>{allSettled ? "Un-settle" : "Settle"}{suffix}</span>
                </button>
                {!multi && (
                  <>
                    <div className="my-1 border-t border-[var(--border)]" />
                    {isThreadSnoozed(single) ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                        onClick={() => {
                          setContextMenu(null);
                          void workspaceStore.unsnoozeThread(single.id);
                        }}
                      >
                        <BellOff size={13} className="text-[var(--amber)]" />
                        <span>Wake thread</span>
                      </button>
                    ) : (
                      <div className="px-2.5 py-1.5 flex items-center gap-1.5">
                        <Clock size={13} className="text-[var(--text-muted)] shrink-0" />
                        <span className="text-[11.5px] text-[var(--text-secondary)] mr-auto">Snooze</span>
                        {(
                          [
                            ["1h", "1h", "1 hour"],
                            ["3h", "3h", "3 hours"],
                            ["tomorrow", "9am", "Tomorrow 9 AM"],
                            ["1w", "1w", "1 week"],
                          ] as const
                        ).map(([preset, label, title]) => (
                          <button
                            key={preset}
                            type="button"
                            role="menuitem"
                            title={`Snooze: ${title}`}
                            className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[10.5px] font-mono text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer"
                            onClick={() => {
                              setContextMenu(null);
                              void workspaceStore.snoozeThread(single.id, computeSnoozeUntil(preset));
                            }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                      onClick={() => {
                        setContextMenu(null);
                        void workspaceStore.setAutoSettle(single.id, Boolean(single.autoSettleDisabledAt));
                      }}
                    >
                      <CheckCircle2
                        size={13}
                        className={single.autoSettleDisabledAt ? "text-[var(--text-muted)]" : "text-[var(--green)]"}
                      />
                      <span>Auto-settle: {single.autoSettleDisabledAt ? "Off" : "On"}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                      onClick={() => {
                        setContextMenu(null);
                        workspaceStore.setActiveModal("thread-tags", single.id);
                      }}
                    >
                      <Tag size={13} className="text-[var(--text-muted)]" />
                      <span>Tags…</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                      onClick={() => {
                        setContextMenu(null);
                        workspaceStore.setActiveModal("move-workspace", single.id);
                      }}
                    >
                      <FolderInput size={13} className="text-[var(--text-muted)]" />
                      <span>Move to project…</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                      onClick={() => {
                        setContextMenu(null);
                        void workspaceStore.createProjectFromThread(single.id);
                      }}
                    >
                      <FolderPlus size={13} className="text-[var(--text-muted)]" />
                      <span>Create project from thread</span>
                    </button>
                    <div className="my-1 border-t border-[var(--border)]" />
                  </>
                )}
                {!multi && (
                  <button
                    type="button"
                    role="menuitem"
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                    onClick={() => {
                      setContextMenu(null);
                      workspaceStore.openThread(single.id, { split: true, focus: true });
                    }}
                  >
                    <SplitSquareHorizontal size={13} className="text-[var(--text-muted)]" />
                    <span>Open in vertical split</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left text-[var(--amber)]"
                  onClick={() => {
                    setContextMenu(null);
                    void Promise.all(
                      targets.map((t) =>
                        workspaceStore.updateThread(t.id, { type: "archive", archived: !allArchived }),
                      ),
                    );
                    if (multi) setSelectedIds([]);
                  }}
                >
                  <Archive size={13} />
                  <span>{allArchived ? "Restore" : "Archive"}{suffix}</span>
                </button>
                {!multi && (
                  <>
                    <div className="my-1 border-t border-[var(--border)]" />
                    <button
                      type="button"
                      role="menuitem"
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--red-soft)] cursor-pointer text-left text-[var(--red)]"
                      onClick={() => {
                        setContextMenu(null);
                        workspaceStore.requestDeleteThread(single.id);
                      }}
                    >
                      <Trash2 size={13} />
                      <span>Delete thread…</span>
                    </button>
                  </>
                )}
              </>
              );
            })() : (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                  onClick={() => {
                    const g = contextMenu.group;
                    setContextMenu(null);
                    workspaceStore.openNewThreadInGroup(g);
                  }}
                >
                  <Plus size={13} className="text-[var(--accent)]" />
                  <span>New thread in group</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                  onClick={() => {
                    const g = contextMenu.group;
                    setContextMenu(null);
                    workspaceStore.openThreadGroupModal({ mode: "edit", group: g });
                  }}
                >
                  <Pencil size={13} className="text-[var(--text-muted)]" />
                  <span>Edit group…</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] cursor-pointer text-left text-[var(--red)]"
                  onClick={() => {
                    const g = contextMenu.group;
                    setContextMenu(null);
                    void workspaceStore.updateGroupForAllMembers(g.id, null);
                  }}
                >
                  <Ungroup size={13} />
                  <span>Dissolve group</span>
                </button>
              </>
            )}
          </div>,
          document.body,
        )}
    </aside>
  );
});
