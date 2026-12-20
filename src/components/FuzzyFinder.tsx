import React, { useEffect, useMemo, useRef, useState } from "react";
import { GitBranch, Search, Sparkles, Terminal } from "lucide-react";
import type { ProjectShell, ThreadShell } from "../protocol/types";
import { EX_COMMANDS } from "../vim/commands";

interface FuzzyItem {
  readonly id: string;
  readonly kind: "thread" | "command";
  readonly title: string;
  readonly subtitle: string;
  readonly badge?: string;
  readonly threadId?: string;
  readonly commandName?: string;
}

interface FuzzyFinderProps {
  readonly open: boolean;
  readonly threads: ReadonlyArray<ThreadShell>;
  readonly projects: ReadonlyArray<ProjectShell>;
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
  onClose,
  onSelectThread,
  onRunCommand,
}) => {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setCursor(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p.title])), [projects]);

  const items = useMemo(() => {
    const all: FuzzyItem[] = [
      ...threads.map((t) => ({
        id: `t:${t.id}`,
        kind: "thread" as const,
        title: t.title,
        subtitle: `${projectMap.get(t.projectId) ?? "workspace"} ${t.branch ? `· ${t.branch}` : ""}`,
        badge: t.modelSelection?.model,
        threadId: t.id,
      })),
      ...EX_COMMANDS.filter((c, i, arr) => arr.findIndex((x) => x.description === c.description) === i).map(
        (cmd) => ({
          id: `c:${cmd.name}`,
          kind: "command" as const,
          title: cmd.usage,
          subtitle: cmd.description,
          badge: "ex",
          commandName: cmd.name,
        }),
      ),
    ];

    const q = query.trim();
    if (!q) return all.slice(0, 80);
    return all
      .map((item) => ({
        item,
        score: fuzzyScore(`${item.title} ${item.subtitle} ${item.badge ?? ""}`, q),
      }))
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 80)
      .map((e) => e.item);
  }, [threads, projectMap, query]);

  const clampedCursor = Math.min(cursor, Math.max(0, items.length - 1));

  // Keep keyboard-selected item visible inside the scrollable results list
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-fuzzy-idx="${clampedCursor}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [open, clampedCursor, items.length]);

  if (!open) return null;

  const selected = items[clampedCursor];

  const activate = (item: FuzzyItem | undefined, split = false) => {
    if (!item) return;
    onClose();
    if (item.kind === "thread" && item.threadId) {
      onSelectThread(item.threadId, split);
    } else if (item.kind === "command" && item.commandName) {
      onRunCommand(item.commandName);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-start justify-center pt-[12vh] px-4"
    >
      <div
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
              if (e.key === "Escape" || (e.ctrlKey && e.key === "[")) {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown" || (e.ctrlKey && (e.key === "j" || e.key === "n"))) {
                e.preventDefault();
                setCursor((c) => Math.min(items.length - 1, c + 1));
              } else if (e.key === "ArrowUp" || (e.ctrlKey && (e.key === "k" || e.key === "p"))) {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              } else if (e.key === "PageDown" || (e.ctrlKey && e.key === "d")) {
                e.preventDefault();
                setCursor((c) => Math.min(items.length - 1, c + 6));
              } else if (e.key === "PageUp" || (e.ctrlKey && e.key === "u")) {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 6));
              } else if (e.ctrlKey && e.key === "v") {
                e.preventDefault();
                activate(selected, true);
              } else if (e.key === "Enter") {
                e.preventDefault();
                activate(selected, e.shiftKey);
              }
            }}
            placeholder="Fuzzy find threads, worktrees, or :commands..."
            className="flex-1 bg-transparent text-sm font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-status)] border border-[var(--border)] font-mono text-[10px] text-[var(--text-muted)]">
            Esc
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[min(420px,55vh)] overflow-y-auto p-1.5 space-y-0.5">
          {items.length === 0 ? (
            <div className="py-8 text-center font-mono text-xs text-[var(--text-muted)]">
              No matches for "{query}"
            </div>
          ) : (
            items.map((item, idx) => {
              const isSelected = idx === clampedCursor;
              return (
                <button
                  key={item.id}
                  data-fuzzy-idx={idx}
                  type="button"
                  onMouseEnter={() => setCursor(idx)}
                  onClick={() => activate(item, false)}
                  className={`w-full text-left px-3 py-2 rounded-lg flex items-center gap-2.5 transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-focus)]/60"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {item.kind === "thread" ? (
                    <GitBranch className="w-3.5 h-3.5 text-[var(--cyan)] shrink-0" />
                  ) : (
                    <Terminal className="w-3.5 h-3.5 text-[var(--purple)] shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-mono font-medium truncate">{item.title}</div>
                    <div className="text-[10.5px] font-mono text-[var(--text-muted)] truncate">
                      {item.subtitle}
                    </div>
                  </div>
                  {item.badge && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-status)] border border-[var(--border)] font-mono text-[10px] text-[var(--text-muted)] shrink-0">
                      {item.kind === "thread" && <Sparkles className="w-2.5 h-2.5 text-[var(--purple)]" />}
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="px-3 py-1.5 border-t border-[var(--border)] bg-[var(--bg-status)] flex items-center justify-between font-mono text-[10px] text-[var(--text-muted)]">
          <span>Ctrl+j/k or ↑/↓ navigate · Enter open · Ctrl+v split</span>
          <span>
            {items.length > 0 ? `${clampedCursor + 1} / ${items.length}` : "0"}
          </span>
        </div>
      </div>
    </div>
  );
};
