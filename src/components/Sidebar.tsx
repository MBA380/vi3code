import React, { useEffect, useMemo, useRef } from "react";
import {
  Bell,
  ChevronDown,
  ChevronRight,
  FolderGit2,
  GitBranch,
  Pin,
  Plus,
  Search,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  SplitSquareHorizontal,
} from "lucide-react";
import type { ProjectShell, ThreadShell } from "../protocol/types";
import { isThreadAttention, isThreadRunning, workspaceStore } from "../state/store";
import type { SidebarFilter } from "../vim/types";

export type SidebarRow =
  | { readonly kind: "project"; readonly project: ProjectShell; readonly count: number }
  | { readonly kind: "thread"; readonly thread: ThreadShell; readonly project: ProjectShell | undefined; readonly quickIndex: number | null };

export function buildSidebarRows(
  projects: ReadonlyArray<ProjectShell>,
  threads: ReadonlyArray<ThreadShell>,
  archivedThreads: ReadonlyArray<ThreadShell>,
  filter: SidebarFilter,
  search: string,
  collapsedProjects: Readonly<Record<string, boolean>>,
): { rows: SidebarRow[]; indexedThreads: ThreadShell[] } {
  const source = filter === "archived" ? archivedThreads : threads;
  const q = search.trim().toLowerCase();

  const filtered = source.filter((t) => {
    if (t.deletedAt) return false;
    if (filter === "active" && t.settledAt) return false;
    if (filter === "running" && !isThreadRunning(t)) return false;
    if (filter === "attention" && !isThreadAttention(t)) return false;
    if (q) {
      const hay = `${t.title} ${t.branch ?? ""} ${t.modelSelection?.model ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Sort: pinned first, then attention/running, then most recently updated
  const sorted = [...filtered].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinnedAt)) - Number(Boolean(a.pinnedAt));
    if (pinDiff !== 0) return pinDiff;
    const attDiff = Number(isThreadAttention(b)) - Number(isThreadAttention(a));
    if (attDiff !== 0) return attDiff;
    const runDiff = Number(isThreadRunning(b)) - Number(isThreadRunning(a));
    if (runDiff !== 0) return runDiff;
    return (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt);
  });

  const indexedThreads = sorted.slice(0, 9);
  const indexById = new Map<string, number>();
  indexedThreads.forEach((t, idx) => indexById.set(t.id, idx + 1));

  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const rows: SidebarRow[] = [];

  for (const project of projects) {
    const projThreads = sorted.filter((t) => t.projectId === project.id);
    if (q && projThreads.length === 0) continue;
    rows.push({ kind: "project", project, count: projThreads.length });
    if (!collapsedProjects[project.id]) {
      for (const thread of projThreads) {
        rows.push({
          kind: "thread",
          thread,
          project,
          quickIndex: indexById.get(thread.id) ?? null,
        });
      }
    }
  }

  // Threads whose project wasn't in projects list
  const orphanThreads = sorted.filter((t) => !projectMap.has(t.projectId));
  for (const thread of orphanThreads) {
    rows.push({
      kind: "thread",
      thread,
      project: undefined,
      quickIndex: indexById.get(thread.id) ?? null,
    });
  }

  return { rows, indexedThreads };
}

interface SidebarProps {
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
  readonly rows: ReadonlyArray<SidebarRow>;
}

const FILTERS: { id: SidebarFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "running", label: "Live" },
  { id: "attention", label: "Inbox" },
  { id: "active", label: "Active" },
  { id: "archived", label: "Arch" },
];

export const Sidebar: React.FC<SidebarProps> = ({
  threads,
  primaryThreadId,
  secondaryThreadId,
  active,
  filter,
  search,
  cursor,
  collapsedProjects,
  rows,
}) => {
  const listRef = useRef<HTMLDivElement | null>(null);
  const attentionCount = useMemo(
    () => threads.filter((t) => isThreadAttention(t)).length,
    [threads],
  );
  const runningCount = useMemo(
    () => threads.filter((t) => isThreadRunning(t)).length,
    [threads],
  );

  useEffect(() => {
    if (!active || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-sidebar-idx="${cursor}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [active, cursor, rows.length]);

  return (
    <aside
      onClick={() => workspaceStore.setActivePane("sidebar")}
      className={`w-[228px] xl:w-[276px] max-w-[42vw] shrink-0 flex flex-col bg-[var(--bg-sidebar)] border-r transition-colors select-none ${
        active ? "border-r-[var(--border-focus)]" : "border-r-[var(--border)]"
      }`}
    >
      {/* Top header */}
      <div className="h-10 px-3 flex items-center justify-between border-b border-[var(--border)]">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-mono font-bold text-[11px]">
            v3
          </span>
          <span className="font-mono font-semibold text-xs tracking-tight text-[var(--text-primary)]">
            vi3code
          </span>
          {runningCount > 0 && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[var(--green-soft)] text-[var(--green)] font-mono text-[10px]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--green)] animate-pulse" />
              {runningCount}
            </span>
          )}
          {attentionCount > 0 && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[var(--amber-soft)] text-[var(--amber)] font-mono text-[10px]">
              <Bell className="w-2.5 h-2.5" />
              {attentionCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="New Worktree Thread (W / Space w)"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.setActiveModal("new-worktree");
            }}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <GitBranch className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="New Thread (n / Space n)"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.setActiveModal("new-thread");
            }}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Filter pills & live search indicator */}
      <div className="px-2 py-1.5 border-b border-[var(--border)] space-y-1.5">
        <div className="flex items-center gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.setSidebarFilter(f.id);
              }}
              className={`flex-1 py-0.5 rounded font-mono text-[10px] transition-colors cursor-pointer ${
                filter === f.id
                  ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                  : "text-[var(--text-muted)] hover:text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        {search && (
          <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[11px] font-mono">
            <Search className="w-3 h-3 text-[var(--accent)]" />
            <span className="truncate text-[var(--text-primary)]">{search}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.setSidebarSearch("");
              }}
              className="ml-auto text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              clear
            </button>
          </div>
        )}
      </div>

      {/* Orca-inspired Worktree & Project List */}
      <div ref={listRef} className="flex-1 overflow-y-auto py-1.5 px-1.5 space-y-0.5">
        {rows.length === 0 && (
          <div className="px-3 py-8 text-center text-xs text-[var(--text-muted)] font-mono">
            No threads match filter.
            <br />
            Press <kbd className="text-[var(--accent)]">f</kbd> to cycle filter or{" "}
            <kbd className="text-[var(--accent)]">n</kbd> to create.
          </div>
        )}
        {rows.map((row, index) => {
          const isCursor = active && index === cursor;

          if (row.kind === "project") {
            const collapsed = Boolean(collapsedProjects[row.project.id]);
            return (
              <div
                key={`proj-${row.project.id}`}
                data-sidebar-idx={index}
                onClick={(e) => {
                  e.stopPropagation();
                  workspaceStore.setActivePane("sidebar");
                  workspaceStore.setSidebarCursor(index);
                  workspaceStore.toggleProjectCollapsed(row.project.id);
                }}
                className={`flex items-center gap-1.5 px-2 py-1 mt-1.5 first:mt-0 rounded text-[11px] font-mono uppercase tracking-wider cursor-pointer transition-colors ${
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
                <span className="ml-auto text-[10px] opacity-70">{row.count}</span>
              </div>
            );
          }

          const { thread, quickIndex } = row;
          const isPrimary = thread.id === primaryThreadId;
          const isSecondary = thread.id === secondaryThreadId;
          const running = isThreadRunning(thread);
          const attention = isThreadAttention(thread);
          const settled = Boolean(thread.settledAt);

          return (
            <div
              key={thread.id}
              data-sidebar-idx={index}
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.setActivePane("sidebar");
                workspaceStore.setSidebarCursor(index);
                workspaceStore.openThread(thread.id, {
                  split: e.shiftKey || e.metaKey,
                  focus: false,
                });
              }}
              onDoubleClick={() => workspaceStore.openThread(thread.id, { focus: true })}
              className={`group relative rounded-md px-2 py-1.5 transition-colors cursor-pointer ${
                isCursor
                  ? "bg-[var(--bg-active)] ring-1 ring-[var(--border-focus)]"
                  : isPrimary || isSecondary
                    ? "bg-[var(--bg-elevated)]"
                    : "hover:bg-[var(--bg-hover)]/70"
              }`}
            >
              <div className="flex items-center gap-1.5">
                {/* Status Indicator */}
                {running ? (
                  <span className="w-2 h-2 rounded-full bg-[var(--green)] animate-pulse shrink-0" title="Running" />
                ) : thread.pendingRuntimeRequest || thread.status === "waiting" ? (
                  <AlertCircle className="w-3 h-3 text-[var(--amber)] shrink-0" />
                ) : attention ? (
                  <span className="w-2 h-2 rounded-full bg-[var(--cyan)] shrink-0" title="Unread update" />
                ) : settled ? (
                  <CheckCircle2 className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)]/60 shrink-0" />
                )}

                <span
                  className={`text-[12.5px] leading-tight truncate ${
                    settled
                      ? "text-[var(--text-muted)]"
                      : isPrimary || isSecondary || isCursor
                        ? "text-[var(--text-primary)] font-medium"
                        : "text-[var(--text-secondary)]"
                  }`}
                >
                  {thread.title}
                </span>

                <div className="ml-auto flex items-center gap-1 shrink-0">
                  {thread.pinnedAt && <Pin className="w-2.5 h-2.5 text-[var(--amber)]" />}
                  {isPrimary && (
                    <span className="px-1 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-mono text-[9px] font-bold">
                      P1
                    </span>
                  )}
                  {isSecondary && (
                    <span className="px-1 rounded bg-[var(--purple)]/20 text-[var(--purple)] font-mono text-[9px] font-bold">
                      P2
                    </span>
                  )}
                  {quickIndex !== null && (
                    <span
                      title={`Jump: Alt+${quickIndex} or g${quickIndex}`}
                      className="px-1 rounded bg-[var(--bg-status)] border border-[var(--border)] text-[var(--text-muted)] font-mono text-[9px]"
                    >
                      {quickIndex}
                    </span>
                  )}
                </div>
              </div>

              {/* Worktree Branch + Model Row */}
              <div className="mt-1 pl-3.5 flex items-center gap-2 text-[10.5px] font-mono text-[var(--text-muted)]">
                {thread.branch && (
                  <span className="inline-flex items-center gap-0.5 truncate max-w-[130px] text-[var(--cyan)]/80">
                    <GitBranch className="w-2.5 h-2.5 shrink-0" />
                    <span className="truncate">{thread.branch}</span>
                  </span>
                )}
                {thread.modelSelection?.model && (
                  <span className="ml-auto inline-flex items-center gap-0.5 truncate max-w-[95px]">
                    <Sparkles className="w-2.5 h-2.5 shrink-0 text-[var(--purple)]/80" />
                    <span className="truncate">{thread.modelSelection.model}</span>
                  </span>
                )}
              </div>

              {/* Hover quick split button */}
              <button
                type="button"
                title="Open in vertical split (v)"
                onClick={(e) => {
                  e.stopPropagation();
                  workspaceStore.openThread(thread.id, { split: true, focus: true });
                }}
                className="opacity-0 group-hover:opacity-100 absolute right-1.5 bottom-1 p-0.5 rounded bg-[var(--bg-status)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer transition-opacity"
              >
                <SplitSquareHorizontal className="w-3 h-3" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Bottom micro keybind footer */}
      <div className="px-2.5 py-1.5 border-t border-[var(--border)] text-[10px] font-mono text-[var(--text-muted)] flex items-center justify-between">
        <span>j/k move · v split · W worktree</span>
        <span>]a inbox</span>
      </div>
    </aside>
  );
};
