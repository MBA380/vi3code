import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Columns2,
  FileDiff,
  GitBranch,
  Pin,
  Send,
  Sparkles,
  Square,
  Terminal,
  X,
} from "lucide-react";
import type { ThreadProjection, ThreadShell } from "../protocol/types";
import { isThreadRunning, workspaceStore } from "../state/store";
import type { VimMode } from "../vim/types";
import { TurnItemCard } from "./TurnItemCard";

interface ThreadPaneProps {
  readonly paneId: "primary" | "secondary";
  readonly thread: ThreadShell | null;
  readonly projection: ThreadProjection | null;
  readonly active: boolean;
  readonly vimMode: VimMode;
  readonly selectedIndex: number;
  readonly expandedItems: Readonly<Record<string, boolean>>;
  readonly isSplit: boolean;
  readonly composerInputRef?: React.RefObject<HTMLTextAreaElement | null>;
}

export const ThreadPane: React.FC<ThreadPaneProps> = ({
  paneId,
  thread,
  projection,
  active,
  vimMode,
  selectedIndex,
  expandedItems,
  isSplit,
  composerInputRef,
}) => {
  const [draft, setDraft] = useState("");
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const localInputRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = composerInputRef ?? localInputRef;

  const items = projection?.items ?? [];
  const running = thread ? isThreadRunning(thread) : false;

  // Keep selected turn item scrolled smoothly into view during Vim j/k motions
  useEffect(() => {
    if (!active || items.length === 0) return;
    const item = items[selectedIndex];
    if (!item || !scrollContainerRef.current) return;
    const el = scrollContainerRef.current.querySelector<HTMLElement>(
      `[data-item-id="${CSS.escape(item.id)}"]`,
    );
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active, selectedIndex, items]);

  const handleSend = () => {
    if (!thread || !draft.trim()) return;
    const text = draft;
    setDraft("");
    void workspaceStore.sendMessage(thread.id, text, false);
    textareaRef.current?.blur();
    workspaceStore.setVimMode("NORMAL");
  };

  if (!thread) {
    return (
      <section
        onClick={() => workspaceStore.setActivePane(paneId)}
        className={`flex-1 flex flex-col items-center justify-center bg-[var(--bg-app)] border-r border-[var(--border)] text-center p-6 ${
          active ? "ring-1 ring-inset ring-[var(--border-focus)]/60" : ""
        }`}
      >
        <div className="max-w-sm space-y-3">
          <div className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] font-mono font-bold text-lg">
            v3
          </div>
          <h2 className="text-sm font-mono font-semibold text-[var(--text-primary)]">
            No thread selected
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Press <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] font-mono text-[var(--accent)]">Space Space</kbd>{" "}
            to fuzzy-jump to any thread, or{" "}
            <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] font-mono text-[var(--accent)]">Space w</kbd>{" "}
            to launch a new worktree thread.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section
      onClick={() => workspaceStore.setActivePane(paneId)}
      className={`flex-1 min-w-0 flex flex-col bg-[var(--bg-app)] transition-colors ${
        isSplit && paneId === "primary" ? "border-r border-[var(--border)]" : ""
      } ${active ? "ring-1 ring-inset ring-[var(--border-focus)]/70" : ""}`}
    >
      {/* Pane Header */}
      <header className="h-10 px-3 flex items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-panel)]/80 shrink-0">
        <span
          className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold ${
            active
              ? "bg-[var(--accent)] text-[#0b0e14]"
              : "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
          }`}
        >
          {paneId === "primary" ? "P1" : "P2"}
        </span>
        <h1 className="text-xs font-semibold text-[var(--text-primary)] truncate">
          {thread.title}
        </h1>
        {thread.branch && (
          <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] font-mono text-[10.5px] text-[var(--cyan)] shrink-0">
            <GitBranch className="w-3 h-3" />
            {thread.branch}
          </span>
        )}
        {thread.interactionMode === "plan" && (
          <span className="px-1.5 py-0.5 rounded bg-[var(--purple)]/20 text-[var(--purple)] font-mono text-[10px] font-semibold uppercase shrink-0">
            PLAN
          </span>
        )}

        <div className="ml-auto flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.setActivePane(paneId);
              workspaceStore.setActiveModal("models");
            }}
            title="Switch Model (Space m)"
            className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border)] font-mono text-[10.5px] text-[var(--text-secondary)] cursor-pointer"
          >
            <Sparkles className="w-3 h-3 text-[var(--purple)]" />
            <span>{thread.modelSelection?.model ?? "default"}</span>
          </button>

          <button
            type="button"
            title="Toggle Pin (p)"
            onClick={(e) => {
              e.stopPropagation();
              void workspaceStore.updateThread(thread.id, {
                type: "pin",
                pinned: !thread.pinnedAt,
              });
            }}
            className={`p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer ${
              thread.pinnedAt ? "text-[var(--amber)]" : "text-[var(--text-muted)]"
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title="Settle Thread (Space s)"
            onClick={(e) => {
              e.stopPropagation();
              void workspaceStore.updateThread(thread.id, {
                type: "settle",
                settled: !thread.settledAt,
              });
            }}
            className={`p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer ${
              thread.settledAt ? "text-[var(--green)]" : "text-[var(--text-muted)]"
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title="Diff Inspector (gd / Space d)"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.setActivePane(paneId);
              workspaceStore.toggleInspector("diff");
            }}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
          >
            <FileDiff className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title="Terminal Drawer (gt / Space t)"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.setActivePane(paneId);
              workspaceStore.toggleInspector("terminal");
            }}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
          >
            <Terminal className="w-3.5 h-3.5" />
          </button>

          {!isSplit ? (
            <button
              type="button"
              title="Split Vertical (Ctrl+w v / Space v)"
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.splitVertical();
              }}
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              title="Close Split (Ctrl+w c)"
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.setActivePane(paneId);
                workspaceStore.closeSplit();
              }}
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--red)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Transcript Scroll Area */}
      <div
        ref={scrollContainerRef}
        data-scroll-pane={paneId}
        className="flex-1 overflow-y-auto px-4 py-4 space-y-2.5"
      >
        {items.length === 0 ? (
          <div className="py-12 text-center text-xs font-mono text-[var(--text-muted)]">
            Empty thread · press <kbd className="text-[var(--accent)]">i</kbd> to start prompting in{" "}
            <span className="text-[var(--cyan)]">{thread.branch ?? "workspace"}</span>.
          </div>
        ) : (
          items.map((item, idx) => (
            <TurnItemCard
              key={item.id}
              item={item}
              selected={active && idx === selectedIndex}
              expanded={Boolean(expandedItems[item.id])}
              onSelect={() => {
                workspaceStore.setActivePane(paneId);
                workspaceStore.setItemCursor(paneId, idx);
              }}
              onToggleExpand={() => workspaceStore.toggleItemExpanded(item.id)}
              onApprove={(requestId, decision) =>
                void workspaceStore.respondToApproval(thread.id, requestId, decision)
              }
            />
          ))
        )}
      </div>

      {/* Composer */}
      <div className="px-3 pb-3 pt-2 border-t border-[var(--border)] bg-[var(--bg-panel)]/70 shrink-0">
        <div
          className={`rounded-lg border transition-colors bg-[var(--bg-elevated)] ${
            active && vimMode === "INSERT"
              ? "border-[var(--green)] ring-1 ring-[var(--green)]/30"
              : "border-[var(--border)]"
          }`}
        >
          <textarea
            ref={textareaRef}
            rows={2}
            value={draft}
            onFocus={() => {
              workspaceStore.setActivePane(paneId);
              workspaceStore.setVimMode("INSERT");
            }}
            onBlur={() => {
              if (workspaceStore.getState().vimMode === "INSERT") {
                workspaceStore.setVimMode("NORMAL");
              }
            }}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" || (e.ctrlKey && e.key === "[")) {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.blur();
                workspaceStore.setVimMode("NORMAL");
                return;
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={
              active && vimMode === "INSERT"
                ? "Type prompt... (Enter to send · Shift+Enter newline · Esc for NORMAL)"
                : "Press [i] to compose · [Space] leader · [:] command"
            }
            className="w-full bg-transparent px-3 pt-2.5 pb-1 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none resize-none font-sans"
          />
          <div className="px-2.5 pb-2 flex items-center justify-between text-[10.5px] font-mono text-[var(--text-muted)]">
            <div className="flex items-center gap-2">
              <span
                className={
                  active && vimMode === "INSERT" ? "text-[var(--green)] font-semibold" : ""
                }
              >
                {active && vimMode === "INSERT" ? "-- INSERT --" : "i insert · za fold · yy yank"}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {running && (
                <button
                  type="button"
                  onClick={() => void workspaceStore.stopThread(thread.id)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--red-soft)] text-[var(--red)] hover:opacity-90 cursor-pointer"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  Stop [S]
                </button>
              )}
              <button
                type="button"
                disabled={!draft.trim()}
                onClick={handleSend}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-[var(--accent)] text-[#0b0e14] font-semibold disabled:opacity-35 hover:opacity-90 cursor-pointer"
              >
                <Send className="w-3 h-3" />
                Send
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
