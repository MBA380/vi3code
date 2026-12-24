import { inputDirection } from "../vim/navigation";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  GitBranch,
  LoaderCircle,
  Pin,
  Search,
  Terminal,
} from "lucide-react";
import type { ProjectShell, ServerConfigSnapshot, ThreadGroup, ThreadShell } from "../protocol/types";
import { isThreadAttention, useWorkspaceSelector } from "../state/store";
import { resolveModelDisplay } from "../utils/display";
import { canonicalCommandName, EX_COMMANDS } from "../vim/commands";
import { ProviderGlyph } from "./ProviderGlyph";
import {
  buildSidebarRows,
  getThreadBackgroundCount,
  isListedSidebarThread,
  isSidebarWorkingThread,
  type SidebarSection,
} from "./Sidebar";
import { ThreadGroupBadgeIcon } from "./ThreadGroupModal";

type FuzzyActionItem =
  | {
      readonly id: string;
      readonly kind: "thread";
      readonly title: string;
      readonly subtitle: string;
      readonly badge?: string;
      readonly modelDisplay?: ReturnType<typeof resolveModelDisplay> | null;
      readonly bgCount: number;
      readonly waitingOnChildren: boolean;
      readonly threadId: string;
      readonly section: SidebarSection;
      readonly pinned: boolean;
      readonly working: boolean;
      readonly waiting: boolean;
      readonly attention: boolean;
      readonly settled: boolean;
      readonly group?: ThreadGroup;
    }
  | {
      readonly id: string;
      readonly kind: "settled-toggle";
      readonly count: number;
      readonly open: boolean;
    }
  | {
      readonly id: string;
      readonly kind: "command";
      readonly title: string;
      readonly subtitle: string;
      readonly badge: string;
      readonly commandName: string;
      readonly searchText: string;
    };

type FuzzyDisplayRow =
  | { readonly kind: "header"; readonly id: string; readonly label: string; readonly count: number }
  | { readonly kind: "item"; readonly item: FuzzyActionItem; readonly actionIndex: number };

interface FuzzyFinderProps {
  readonly open: boolean;
  readonly threads: ReadonlyArray<ThreadShell>;
  readonly projects: ReadonlyArray<ProjectShell>;
  readonly serverConfig?: ServerConfigSnapshot | null;
  readonly threadGroupsEnabled?: boolean;
  readonly onClose: () => void;
  readonly onSelectThread: (threadId: string, split: boolean) => void;
  readonly onRunCommand: (command: string) => void;
}

function fuzzyScore(text: string, query: string): number {
  if (!query) return 1;
  const hay = text.toLowerCase();
  const needle = query.toLowerCase();
  const exactIdx = hay.indexOf(needle);
  if (exactIdx >= 0) return 100 - exactIdx;
  let score = 0;
  let pos = 0;
  for (const ch of needle) {
    const found = hay.indexOf(ch, pos);
    if (found < 0) return -1;
    score += found === pos ? 8 : 3;
    pos = found + 1;
  }
  return score;
}

export const FuzzyFinder: React.FC<FuzzyFinderProps> = ({
  open,
  threads,
  projects,
  serverConfig,
  threadGroupsEnabled = false,
  onClose,
  onSelectThread,
  onRunCommand,
}) => {
  const storeServerConfig = useWorkspaceSelector((s) => s.serverConfig);
  const providers = (serverConfig ?? storeServerConfig)?.providers;
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [settledExpanded, setSettledExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const activatedRef = useRef(false);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    activatedRef.current = false;
    lastPointerRef.current = null;
    setQuery("");
    setCursor(0);
    setSettledExpanded(false);
    const timer = setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      clearTimeout(timer);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (!activatedRef.current && prev?.isConnected && typeof prev.focus === "function") {
        prev.focus({ preventScroll: true });
      }
    };
  }, [open]);

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p.title])), [projects]);

  const uniqueCommands = useMemo(() => {
    const grouped = new Map<string, { cmd: (typeof EX_COMMANDS)[number]; names: string[] }>();
    for (const cmd of EX_COMMANDS) {
      const canonical = canonicalCommandName(cmd.name);
      const existing = grouped.get(canonical);
      if (existing) existing.names.push(`:${cmd.name}`);
      else grouped.set(canonical, { cmd, names: [`:${cmd.name}`] });
    }
    return [...grouped.values()].map(
      ({ cmd, names }): Extract<FuzzyActionItem, { kind: "command" }> => ({
        id: `c:${cmd.name}`,
        kind: "command",
        title: cmd.usage,
        subtitle: cmd.description,
        badge: "ex",
        commandName: cmd.name,
        searchText: `${cmd.usage} ${names.join(" ")} ${cmd.description}`,
      }),
    );
  }, []);

  const { displayRows, actionItems } = useMemo(() => {
    const toThreadItem = (
      t: ThreadShell,
      section: SidebarSection,
    ): Extract<FuzzyActionItem, { kind: "thread" }> => {
      const projTitle = projectMap.get(t.projectId) ?? "No project";
      const modelDisplay = t.modelSelection ? resolveModelDisplay(t.modelSelection, providers) : null;
      const bgCount = getThreadBackgroundCount(t);
      const waitingOnChildren = bgCount > 0 && !t.pendingRuntimeRequest;
      return {
        id: `t:${t.id}`,
        kind: "thread",
        title: t.title,
        subtitle: t.branch ? `${projTitle} · ${t.branch}` : projTitle,
        badge: modelDisplay?.modelLabel,
        modelDisplay,
        bgCount,
        waitingOnChildren,
        threadId: t.id,
        section,
        pinned: Boolean(t.pinnedAt),
        working: isSidebarWorkingThread(t),
        waiting: Boolean(t.pendingRuntimeRequest || (t.status === "waiting" && !waitingOnChildren)),
        attention: isThreadAttention(t),
        settled: Boolean(t.settledAt),
        group: threadGroupsEnabled && t.group ? t.group : undefined,
      };
    };

    const q = query.trim();

    // Empty query: mirror the Sidebar layout (Pinned -> Active -> Working -> collapsible Settled)
    if (!q) {
      const { rows } = buildSidebarRows(
        projects,
        threads,
        [],
        "all",
        "",
        {},
        "activity",
        true,
        true,
        {},
        undefined,
        threadGroupsEnabled,
      );

      const pinned: Extract<FuzzyActionItem, { kind: "thread" }>[] = [];
      const active: Extract<FuzzyActionItem, { kind: "thread" }>[] = [];
      const working: Extract<FuzzyActionItem, { kind: "thread" }>[] = [];
      const settled: Extract<FuzzyActionItem, { kind: "thread" }>[] = [];

      for (const row of rows) {
        if (row.kind !== "thread") continue;
        const item = toThreadItem(row.thread, row.section);
        if (row.section === "pinned") pinned.push(item);
        else if (row.section === "working") working.push(item);
        else if (row.section === "settled") settled.push(item);
        else active.push(item);
      }

      const display: FuzzyDisplayRow[] = [];
      const actions: FuzzyActionItem[] = [];
      const pushSection = (id: string, label: string, list: FuzzyActionItem[]) => {
        if (list.length === 0) return;
        display.push({ kind: "header", id, label, count: list.length });
        for (const item of list) {
          display.push({ kind: "item", item, actionIndex: actions.length });
          actions.push(item);
        }
      };

      pushSection("hdr-pinned", "Pinned", pinned);
      pushSection("hdr-active", "Active", active);
      pushSection("hdr-working", "Working", working);

      if (settled.length > 0) {
        const toggleItem: Extract<FuzzyActionItem, { kind: "settled-toggle" }> = {
          id: "settled-toggle",
          kind: "settled-toggle",
          count: settled.length,
          open: settledExpanded,
        };
        display.push({ kind: "item", item: toggleItem, actionIndex: actions.length });
        actions.push(toggleItem);
        if (settledExpanded) {
          for (const item of settled.slice(0, 60)) {
            display.push({ kind: "item", item, actionIndex: actions.length });
            actions.push(item);
          }
        }
      }

      return { displayRows: display, actionItems: actions };
    }

    // Command search (`:...`)
    if (q.startsWith(":")) {
      const matches = uniqueCommands
        .map((item) => ({ item, score: fuzzyScore(item.searchText, q) }))
        .filter((e) => e.score >= 0)
        .sort((a, b) => b.score - a.score)
        .map((e) => e.item);
      const display: FuzzyDisplayRow[] = [];
      if (matches.length > 0) {
        display.push({ kind: "header", id: "hdr-cmd", label: "Commands", count: matches.length });
      }
      matches.forEach((item, idx) => display.push({ kind: "item", item, actionIndex: idx }));
      return { displayRows: display, actionItems: matches };
    }

    // Fuzzy query across all listed threads (Pinned/Active/Working prioritized over Settled) + commands
    const listedThreads = threads.filter((t) => isListedSidebarThread(t));
    const scoredThreads = listedThreads
      .map((t) => {
        const section: SidebarSection = t.settledAt
          ? "settled"
          : t.pinnedAt
            ? "pinned"
            : isSidebarWorkingThread(t)
              ? "working"
              : "active";
        const item = toThreadItem(t, section);
        const hay = `${item.title} ${item.subtitle} ${item.badge ?? ""} ${item.group?.name ?? ""}`;
        const raw = fuzzyScore(hay, q);
        if (raw < 0) return null;
        const boost = section === "settled" ? 0 : section === "pinned" ? 14 : 10;
        return { item, score: raw + boost };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 50)
      .map((e) => e.item);

    const scoredCommands = uniqueCommands
      .map((item) => ({ item, score: fuzzyScore(item.searchText, q) }))
      .filter((e) => e.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
      .map((e) => e.item);

    const activeMatches = scoredThreads.filter((t) => !t.settled);
    const settledMatches = scoredThreads.filter((t) => t.settled);

    const display: FuzzyDisplayRow[] = [];
    const actions: FuzzyActionItem[] = [];
    const pushSection = (id: string, label: string, list: FuzzyActionItem[]) => {
      if (list.length === 0) return;
      display.push({ kind: "header", id, label, count: list.length });
      for (const item of list) {
        display.push({ kind: "item", item, actionIndex: actions.length });
        actions.push(item);
      }
    };

    pushSection("hdr-active-q", "Active & Working", activeMatches);
    pushSection("hdr-settled-q", "Settled", settledMatches);
    pushSection("hdr-cmd-q", "Commands", scoredCommands);

    return { displayRows: display, actionItems: actions };
  }, [projects, threads, projectMap, providers, query, settledExpanded, threadGroupsEnabled, uniqueCommands]);

  const clampedCursor = Math.max(0, Math.min(cursor, actionItems.length - 1));

  // Keep keyboard-selected item visible inside the scrollable results list
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-fuzzy-idx="${clampedCursor}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [open, clampedCursor, actionItems.length]);

  if (!open) return null;

  const selected = actionItems[clampedCursor];

  const activate = (item: FuzzyActionItem | undefined, split = false) => {
    if (!item) return;
    if (item.kind === "settled-toggle") {
      setSettledExpanded((v) => !v);
      return;
    }
    activatedRef.current = true;
    onClose();
    if (item.kind === "thread") {
      onSelectThread(item.threadId, split);
    } else if (item.kind === "command") {
      onRunCommand(item.commandName);
    }
  };

  const handlePointerMove = (e: React.MouseEvent, idx: number) => {
    const last = lastPointerRef.current;
    if (last && last.x === e.clientX && last.y === e.clientY) return;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    setCursor(idx);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-start justify-center pt-[12vh] px-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Fuzzy finder"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-xl border border-[var(--border-focus)]/70 bg-[var(--bg-sidebar)] shadow-2xl overflow-hidden"
      >
        <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center gap-2.5 bg-[var(--bg-elevated)]">
          <Search className="w-4 h-4 text-[var(--accent)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              const direction = inputDirection(e);
              if (e.key === "Escape" || (e.ctrlKey && e.key === "[")) {
                e.preventDefault();
                onClose();
              } else if (e.key === "Tab" && !query.trim()) {
                e.preventDefault();
                setSettledExpanded((v) => !v);
              } else if (direction) {
                e.preventDefault();
                setCursor(Math.max(0, Math.min(actionItems.length - 1, clampedCursor + direction)));
              } else if (e.key === "PageDown" || (e.ctrlKey && e.key === "d")) {
                e.preventDefault();
                setCursor(Math.max(0, Math.min(actionItems.length - 1, clampedCursor + 6)));
              } else if (e.key === "PageUp" || (e.ctrlKey && e.key === "u")) {
                e.preventDefault();
                setCursor(Math.max(0, clampedCursor - 6));
              } else if (e.key === "Enter") {
                e.preventDefault();
                activate(selected, e.shiftKey || e.ctrlKey || e.metaKey);
              }
            }}
            placeholder="Fuzzy find threads, worktrees, or :commands..."
            className="flex-1 bg-transparent text-sm font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-status)] border border-[var(--border)] font-mono text-[10px] text-[var(--text-muted)]">
            Esc
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[min(440px,58vh)] overflow-y-auto p-1.5 space-y-0.5">
          {actionItems.length === 0 ? (
            <div className="py-8 text-center font-mono text-xs text-[var(--text-muted)]">
              No matches for "{query}"
            </div>
          ) : (
            displayRows.map((row) => {
              if (row.kind === "header") {
                return (
                  <div
                    key={row.id}
                    data-fuzzy-section={row.label}
                    className="px-2.5 pt-2 pb-1 first:pt-1 flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-[var(--text-muted)]"
                  >
                    <span>{row.label}</span>
                    <span>{row.count}</span>
                  </div>
                );
              }

              const { item, actionIndex } = row;
              const isSelected = actionIndex === clampedCursor;

              if (item.kind === "settled-toggle") {
                return (
                  <button
                    key={item.id}
                    data-fuzzy-idx={actionIndex}
                    data-fuzzy-settled-toggle="true"
                    type="button"
                    onMouseMove={(e) => handlePointerMove(e, actionIndex)}
                    onClick={() => setSettledExpanded((v) => !v)}
                    className={`w-full mt-1 text-left px-3 py-2 rounded-lg flex items-center justify-between text-xs font-mono transition-colors cursor-pointer border-t border-[var(--border)]/60 ${
                      isSelected
                        ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-focus)]/60"
                        : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {item.open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                      <CheckCircle2 className="w-3.5 h-3.5 opacity-75" />
                      <span>Settled</span>
                    </span>
                    <span className="text-[10.5px] opacity-80">
                      {item.open && item.count > 60 ? `60 / ${item.count}` : item.count}
                    </span>
                  </button>
                );
              }

              return (
                <button
                  key={item.id}
                  data-fuzzy-idx={actionIndex}
                  type="button"
                  onMouseMove={(e) => handlePointerMove(e, actionIndex)}
                  onClick={() => activate(item, false)}
                  className={`w-full text-left px-3 py-2 rounded-lg flex items-center gap-2.5 transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-focus)]/60"
                      : item.kind === "thread" && item.settled
                        ? "text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {item.kind === "thread" ? (
                    item.waitingOnChildren ? (
                      <CircleDashed className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
                    ) : item.working ? (
                      <LoaderCircle className="w-3.5 h-3.5 text-[var(--accent)] animate-spin shrink-0" />
                    ) : item.waiting ? (
                      <AlertCircle className="w-3.5 h-3.5 text-[var(--amber)] shrink-0" />
                    ) : item.pinned ? (
                      <Pin className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                    ) : item.settled ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    ) : (
                      <GitBranch className="w-3.5 h-3.5 text-[var(--cyan)] shrink-0" />
                    )
                  ) : (
                    <Terminal className="w-3.5 h-3.5 text-[var(--purple)] shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-mono font-medium truncate flex items-center gap-1.5">
                      <span className="truncate">{item.title}</span>
                      {item.kind === "thread" && item.attention && !item.settled && (
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0" />
                      )}
                    </div>
                    <div className="text-[10.5px] font-mono text-[var(--text-muted)] truncate flex items-center gap-1.5">
                      {item.kind === "thread" && item.group && (
                        <span className="inline-flex items-center gap-1 text-[var(--text-secondary)] shrink-0">
                          <ThreadGroupBadgeIcon icon={item.group.icon} size={11} />
                          <span>{item.group.name}</span>
                          <span>·</span>
                        </span>
                      )}
                      <span className="truncate">{item.subtitle}</span>
                    </div>
                  </div>
                  {item.kind === "thread" && item.bgCount > 0 && (
                    <span
                      title={`${item.bgCount} running background ${item.bgCount === 1 ? "task" : "tasks"}`}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--bg-status)] border border-[var(--border)] font-mono text-[10px] text-[var(--text-secondary)] shrink-0"
                    >
                      <Bot className="w-2.5 h-2.5 shrink-0 opacity-85" />
                      <span>{item.bgCount}</span>
                    </span>
                  )}
                  {item.badge && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-status)] border border-[var(--border)] font-mono text-[10px] text-[var(--text-muted)] shrink-0">
                      {item.kind === "thread" && item.modelDisplay && (
                        <ProviderGlyph
                          providerId={item.modelDisplay.providerId}
                          driverKind={item.modelDisplay.driverKind}
                          label={item.modelDisplay.providerLabel}
                          size={12}
                        />
                      )}
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="px-3 py-1.5 border-t border-[var(--border)] bg-[var(--bg-status)] flex items-center justify-between font-mono text-[10px] text-[var(--text-muted)]">
          <span>
            Ctrl+j/k or ↑/↓ navigate · Enter open · Shift+Enter split
            {!query.trim() ? " · Tab settled" : ""}
          </span>
          <span>
            {actionItems.length > 0 ? `${clampedCursor + 1} / ${actionItems.length}` : "0"}
          </span>
        </div>
      </div>
    </div>
  );
};
