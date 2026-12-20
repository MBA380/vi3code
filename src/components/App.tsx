import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseExCommand } from "../vim/commands";
import { INITIAL_KEY_ENGINE_STATE, processNormalKey } from "../vim/keyEngine";
import type { KeyEngineState, PaneId, VimAction } from "../vim/types";
import { isThreadAttention, useWorkspaceState, workspaceStore } from "../state/store";
import { FuzzyFinder } from "./FuzzyFinder";
import { InspectorDrawer } from "./InspectorDrawer";
import {
  ConnectionModal,
  HelpModal,
  ModelPickerModal,
  NewThreadModal,
  RenameThreadModal,
} from "./Modals";
import { Sidebar, buildSidebarRows } from "./Sidebar";
import { StatusLine } from "./StatusLine";
import { ThreadPane } from "./ThreadPane";
import { WhichKeyOverlay } from "./WhichKeyOverlay";

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export const App: React.FC = () => {
  const state = useWorkspaceState();
  const [keyState, setKeyState] = useState<KeyEngineState>(INITIAL_KEY_ENGINE_STATE);
  const [commandText, setCommandText] = useState("");
  const primaryComposerRef = useRef<HTMLTextAreaElement | null>(null);
  const secondaryComposerRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    void workspaceStore.boot();
    // Reset pending Vim key sequences when tiling WMs (e.g. niri) shift focus away
    const onBlur = () => {
      setKeyState(INITIAL_KEY_ENGINE_STATE);
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);

  const { rows: sidebarRows, indexedThreads } = useMemo(
    () =>
      buildSidebarRows(
        state.projects,
        state.threads,
        state.archivedThreads,
        state.sidebarFilter,
        state.sidebarSearch,
        state.collapsedProjects,
      ),
    [
      state.projects,
      state.threads,
      state.archivedThreads,
      state.sidebarFilter,
      state.sidebarSearch,
      state.collapsedProjects,
    ],
  );

  const primaryThread = workspaceStore.getThreadById(state.primaryThreadId);
  const secondaryThread = workspaceStore.getThreadById(state.secondaryThreadId);
  const focusedThreadId = workspaceStore.getFocusedThreadId();
  const focusedThread = workspaceStore.getThreadById(focusedThreadId);
  const focusedCwd = workspaceStore.getThreadCwd(focusedThreadId);

  const visiblePaneOrder = useMemo<PaneId[]>(() => {
    const order: PaneId[] = [];
    if (state.sidebarOpen) order.push("sidebar");
    order.push("primary");
    if (state.secondaryThreadId) order.push("secondary");
    if (state.inspectorOpen) order.push("inspector");
    return order;
  }, [state.sidebarOpen, state.secondaryThreadId, state.inspectorOpen]);

  const executeExCommand = useCallback(
    (raw: string) => {
      const parsed = parseExCommand(raw);
      const activeTid = workspaceStore.getFocusedThreadId();
      switch (parsed.kind) {
        case "new":
          if (parsed.title && state.projects[0]) {
            void workspaceStore.launchThread({
              projectId: state.projects[0].id,
              title: parsed.title,
              worktree: parsed.worktree,
            });
          } else {
            workspaceStore.setActiveModal(parsed.worktree ? "new-worktree" : "new-thread");
          }
          break;
        case "split":
          if (parsed.action === "vsplit") workspaceStore.splitVertical();
          else if (parsed.action === "close") workspaceStore.closeSplit();
          else workspaceStore.toggleZenMode();
          break;
        case "inspector":
          if (parsed.tab === "close") {
            if (state.inspectorOpen) workspaceStore.toggleInspector();
          } else {
            workspaceStore.setInspectorTab(parsed.tab);
            workspaceStore.setActivePane("inspector");
          }
          break;
        case "thread":
          if (!activeTid) break;
          if (parsed.action === "archive") {
            void workspaceStore.updateThread(activeTid, { type: "archive", archived: true });
            workspaceStore.pushToast("Thread archived", "info");
          } else if (parsed.action === "settle") {
            void workspaceStore.updateThread(activeTid, { type: "settle", settled: true });
            workspaceStore.pushToast("Thread settled", "success");
          } else if (parsed.action === "unsettle") {
            void workspaceStore.updateThread(activeTid, { type: "settle", settled: false });
          } else if (parsed.action === "pin") {
            const t = workspaceStore.getThreadById(activeTid);
            void workspaceStore.updateThread(activeTid, { type: "pin", pinned: !t?.pinnedAt });
          } else if (parsed.action === "stop") {
            void workspaceStore.stopThread(activeTid);
          } else if (parsed.action === "rename" && parsed.arg) {
            void workspaceStore.updateThread(activeTid, { type: "rename", title: parsed.arg });
            workspaceStore.pushToast(`Renamed → ${parsed.arg}`, "success");
          }
          break;
        case "model":
          workspaceStore.setActiveModal("models");
          break;
        case "mode":
          if (activeTid) {
            void workspaceStore.updateThread(activeTid, {
              type: "interactionMode",
              mode: parsed.mode,
            });
            workspaceStore.pushToast(`Interaction mode → ${parsed.mode}`, "info");
          }
          break;
        case "theme":
          if (parsed.theme) {
            workspaceStore.setTheme(parsed.theme);
          } else {
            const order = ["tokyo-night", "catppuccin", "gruvbox", "obsidian"] as const;
            const next = order[(order.indexOf(state.theme) + 1) % order.length]!;
            workspaceStore.setTheme(next);
          }
          break;
        case "connect":
          if (parsed.url) {
            void workspaceStore.connectRemote(parsed.url).catch((err) => {
              workspaceStore.pushToast(
                `Connect failed: ${err instanceof Error ? err.message : String(err)}`,
                "error",
              );
            });
          } else {
            workspaceStore.setActiveModal("connection");
          }
          break;
        case "demo":
          void workspaceStore.connectDemo();
          workspaceStore.pushToast("Switched to Interactive Sandbox", "info");
          break;
        case "help":
          workspaceStore.setActiveModal("help");
          break;
        case "unknown":
          if (raw.trim()) {
            workspaceStore.pushToast(`Unknown command: :${raw.trim()}`, "warning");
          }
          break;
      }
    },
    [state.projects, state.inspectorOpen, state.theme],
  );

  const dispatchVimAction = useCallback(
    (action: VimAction) => {
      const pane = state.activePane;
      const paneKey = pane === "secondary" ? "secondary" : "primary";
      const activeTid = pane === "secondary" ? state.secondaryThreadId : state.primaryThreadId;
      const activeItems = activeTid ? state.projections[activeTid]?.items ?? [] : [];

      switch (action.type) {
        case "focus.pane": {
          const idx = visiblePaneOrder.indexOf(pane);
          if (action.direction === "left" && idx > 0) {
            workspaceStore.setActivePane(visiblePaneOrder[idx - 1]!);
          } else if (action.direction === "right" && idx >= 0 && idx < visiblePaneOrder.length - 1) {
            workspaceStore.setActivePane(visiblePaneOrder[idx + 1]!);
          } else if (action.direction === "down" || action.direction === "up") {
            const nextIdx = (idx + 1) % visiblePaneOrder.length;
            workspaceStore.setActivePane(visiblePaneOrder[nextIdx]!);
          }
          break;
        }
        case "focus.paneById":
          workspaceStore.setActivePane(action.pane);
          break;
        case "workspace.splitVertical":
          workspaceStore.splitVertical();
          break;
        case "workspace.closeSplit":
          workspaceStore.closeSplit();
          break;
        case "workspace.toggleZen":
          workspaceStore.toggleZenMode();
          break;
        case "workspace.selectThreadIndex": {
          const target = indexedThreads[action.index - 1];
          if (target) workspaceStore.openThread(target.id, { focus: true });
          break;
        }
        case "workspace.nextAttention": {
          const attentionThreads = state.threads.filter((t) => isThreadAttention(t));
          if (attentionThreads.length === 0) {
            workspaceStore.pushToast("Inbox clear — no threads need attention", "success");
            break;
          }
          const currIdx = attentionThreads.findIndex((t) => t.id === focusedThreadId);
          const nextIdx =
            currIdx < 0
              ? 0
              : (currIdx + action.direction + attentionThreads.length) % attentionThreads.length;
          workspaceStore.openThread(attentionThreads[nextIdx]!.id, { focus: true });
          break;
        }
        case "cursor.move": {
          if (pane === "sidebar") {
            const max = Math.max(0, sidebarRows.length - 1);
            workspaceStore.setSidebarCursor(Math.min(max, Math.max(0, state.sidebarCursor + action.delta)));
          } else if (pane === "inspector") {
            workspaceStore.setInspectorCursor(Math.max(0, state.inspectorCursor + action.delta));
            const el = document.querySelector<HTMLElement>('[data-scroll-pane="inspector"]');
            el?.scrollBy({ top: action.delta * 48, behavior: "smooth" });
          } else {
            const max = Math.max(0, activeItems.length - 1);
            const curr = state.itemCursorByPane[paneKey];
            workspaceStore.setItemCursor(paneKey, Math.min(max, Math.max(0, curr + action.delta)));
          }
          break;
        }
        case "cursor.top":
          if (pane === "sidebar") workspaceStore.setSidebarCursor(0);
          else if (pane === "inspector") {
            workspaceStore.setInspectorCursor(0);
            document.querySelector<HTMLElement>('[data-scroll-pane="inspector"]')?.scrollTo({ top: 0, behavior: "smooth" });
          } else {
            workspaceStore.setItemCursor(paneKey, 0);
          }
          break;
        case "cursor.bottom":
          if (pane === "sidebar") workspaceStore.setSidebarCursor(Math.max(0, sidebarRows.length - 1));
          else if (pane === "inspector") {
            const el = document.querySelector<HTMLElement>('[data-scroll-pane="inspector"]');
            if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
          } else {
            workspaceStore.setItemCursor(paneKey, Math.max(0, activeItems.length - 1));
          }
          break;
        case "cursor.halfPage": {
          const scrollTarget = document.querySelector<HTMLElement>(
            `[data-scroll-pane="${pane === "inspector" ? "inspector" : paneKey}"]`,
          );
          if (scrollTarget) {
            scrollTarget.scrollBy({ top: action.direction * Math.round(scrollTarget.clientHeight * 0.5), behavior: "smooth" });
          }
          if (pane === "primary" || pane === "secondary") {
            const max = Math.max(0, activeItems.length - 1);
            const curr = state.itemCursorByPane[paneKey];
            workspaceStore.setItemCursor(paneKey, Math.min(max, Math.max(0, curr + action.direction * 3)));
          }
          break;
        }
        case "cursor.jumpSection": {
          if (pane === "primary" || pane === "secondary") {
            const matches = activeItems
              .map((item, idx) => ({ item, idx }))
              .filter(({ item }) => {
                if (action.kind === "message") return item.type === "user_message" || item.type === "assistant_message";
                if (action.kind === "tool") return item.type === "command_execution" || item.type === "file_change" || item.type === "dynamic_tool";
                if (action.kind === "error") return item.type === "error" || item.type === "approval_request";
                return true;
              });
            if (matches.length === 0) break;
            const curr = state.itemCursorByPane[paneKey];
            const found =
              action.direction > 0
                ? matches.find((m) => m.idx > curr) ?? matches[0]
                : [...matches].reverse().find((m) => m.idx < curr) ?? matches[matches.length - 1];
            if (found) workspaceStore.setItemCursor(paneKey, found.idx);
          }
          break;
        }
        case "fold.toggle":
        case "fold.open":
        case "fold.close": {
          if (pane === "sidebar") {
            const row = sidebarRows[state.sidebarCursor];
            if (row?.kind === "project") {
              workspaceStore.toggleProjectCollapsed(
                row.project.id,
                action.type === "fold.close" ? true : action.type === "fold.open" ? false : undefined,
              );
            } else if (row?.kind === "thread" && action.type === "fold.open") {
              workspaceStore.openThread(row.thread.id, { focus: true });
            }
          } else if (pane === "primary" || pane === "secondary") {
            const item = activeItems[state.itemCursorByPane[paneKey]];
            if (item) {
              workspaceStore.toggleItemExpanded(
                item.id,
                action.type === "fold.open" ? true : action.type === "fold.close" ? false : undefined,
              );
            }
          }
          break;
        }
        case "fold.openAll":
          if (activeTid) workspaceStore.setAllItemsExpanded(activeTid, true);
          break;
        case "fold.closeAll":
          if (activeTid) workspaceStore.setAllItemsExpanded(activeTid, false);
          break;
        case "sidebar.openSelected": {
          const row = sidebarRows[state.sidebarCursor];
          if (row?.kind === "project") {
            workspaceStore.toggleProjectCollapsed(row.project.id);
          } else if (row?.kind === "thread") {
            workspaceStore.openThread(row.thread.id, { split: action.split, focus: true });
          }
          break;
        }
        case "sidebar.toggle":
          workspaceStore.toggleSidebar();
          break;
        case "sidebar.cycleFilter":
          workspaceStore.cycleSidebarFilter();
          break;
        case "thread.new":
          workspaceStore.setActiveModal(action.worktree ? "new-worktree" : "new-thread");
          break;
        case "thread.pinToggle": {
          const row = pane === "sidebar" ? sidebarRows[state.sidebarCursor] : null;
          const t = row?.kind === "thread" ? row.thread : focusedThread;
          if (t) void workspaceStore.updateThread(t.id, { type: "pin", pinned: !t.pinnedAt });
          break;
        }
        case "thread.settleToggle": {
          const row = pane === "sidebar" ? sidebarRows[state.sidebarCursor] : null;
          const t = row?.kind === "thread" ? row.thread : focusedThread;
          if (t) {
            void workspaceStore.updateThread(t.id, { type: "settle", settled: !t.settledAt });
            workspaceStore.pushToast(t.settledAt ? "Thread unsettled" : "Thread settled", "success");
          }
          break;
        }
        case "thread.archive": {
          const row = pane === "sidebar" ? sidebarRows[state.sidebarCursor] : null;
          const t = row?.kind === "thread" ? row.thread : focusedThread;
          if (t) {
            void workspaceStore.updateThread(t.id, { type: "archive", archived: !t.archivedAt });
            workspaceStore.pushToast(t.archivedAt ? "Thread restored" : "Thread archived", "info");
          }
          break;
        }
        case "thread.rename":
          workspaceStore.setActiveModal("rename");
          break;
        case "thread.stop":
          if (focusedThreadId) void workspaceStore.stopThread(focusedThreadId);
          break;
        case "thread.yank": {
          const item = activeItems[state.itemCursorByPane[paneKey]];
          if (!item) break;
          const text =
            "text" in item && typeof item.text === "string"
              ? item.text
              : "markdown" in item && typeof item.markdown === "string"
                ? item.markdown
                : "output" in item && typeof item.output === "string"
                  ? item.output
                  : "diffStr" in item && typeof item.diffStr === "string"
                    ? item.diffStr
                    : JSON.stringify(item, null, 2);
          void navigator.clipboard?.writeText(text).catch(() => {});
          workspaceStore.pushToast("Yanked item to clipboard", "success");
          break;
        }
        case "thread.approve":
        case "thread.decline": {
          if (!focusedThreadId) break;
          const pendingApproval = activeItems.find(
            (i) => i.type === "approval_request" && (i.status === "waiting" || i.status === "running"),
          );
          if (pendingApproval && pendingApproval.type === "approval_request") {
            void workspaceStore.respondToApproval(
              focusedThreadId,
              pendingApproval.requestId,
              action.type === "thread.approve" ? "accept" : "decline",
            );
          }
          break;
        }
        case "mode.insert": {
          const ref = pane === "secondary" ? secondaryComposerRef : primaryComposerRef;
          workspaceStore.setVimMode("INSERT");
          setTimeout(() => {
            const el = ref.current;
            if (!el) return;
            el.focus();
            const pos = action.position === "start" ? 0 : el.value.length;
            el.setSelectionRange(pos, pos);
          }, 0);
          break;
        }
        case "mode.normal":
          workspaceStore.setVimMode("NORMAL");
          break;
        case "mode.command":
          setCommandText(action.initial ?? "");
          workspaceStore.setVimMode("COMMAND");
          break;
        case "mode.search":
          workspaceStore.setActivePane("sidebar");
          if (!state.sidebarOpen) workspaceStore.toggleSidebar();
          workspaceStore.setVimMode("SEARCH");
          break;
        case "inspector.toggle":
          workspaceStore.toggleInspector(action.tab);
          break;
        case "inspector.nextTab":
          workspaceStore.nextInspectorTab();
          break;
        case "modal.open":
          workspaceStore.setActiveModal(action.modal);
          break;
        case "thread.toggleInteractionMode":
          if (focusedThread) {
            const next = focusedThread.interactionMode === "plan" ? "default" : "plan";
            void workspaceStore.updateThread(focusedThread.id, {
              type: "interactionMode",
              mode: next,
            });
            workspaceStore.pushToast(`Mode → ${next.toUpperCase()}`, "info");
          }
          break;
        case "search.next":
          break;
      }
    },
    [
      state.activePane,
      state.primaryThreadId,
      state.secondaryThreadId,
      state.projections,
      state.sidebarCursor,
      state.inspectorCursor,
      state.itemCursorByPane,
      state.threads,
      state.sidebarOpen,
      visiblePaneOrder,
      indexedThreads,
      sidebarRows,
      focusedThreadId,
      focusedThread,
    ],
  );

  // Global Vim key listener
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Allow modals & inline inputs to own keys when active
      if (state.activeModal !== null) return;
      if (state.vimMode === "COMMAND" || state.vimMode === "SEARCH") return;

      // Global Escape from any focused input back to NORMAL mode
      if (state.vimMode === "INSERT" || isEditableElement(event.target)) {
        if (event.key === "Escape" || (event.ctrlKey && event.key === "[")) {
          event.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur?.();
          workspaceStore.setVimMode("NORMAL");
          setKeyState(INITIAL_KEY_ENGINE_STATE);
        }
        return;
      }

      const result = processNormalKey(
        keyState,
        {
          key: event.key,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
        },
        state.activePane,
      );

      if (result.consumed) {
        event.preventDefault();
        event.stopPropagation();
      }
      setKeyState(result.state);
      if (result.action) {
        dispatchVimAction(result.action);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keyState, state.vimMode, state.activePane, state.activeModal, dispatchVimAction]);

  return (
    <div className="h-dvh w-dvw flex flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Main Orca-inspired Split Workspace */}
      <main className="flex-1 min-h-0 flex overflow-hidden">
        {state.sidebarOpen && (
          <Sidebar
            projects={state.projects}
            threads={state.threads}
            archivedThreads={state.archivedThreads}
            primaryThreadId={state.primaryThreadId}
            secondaryThreadId={state.secondaryThreadId}
            active={state.activePane === "sidebar"}
            filter={state.sidebarFilter}
            search={state.sidebarSearch}
            cursor={Math.min(state.sidebarCursor, Math.max(0, sidebarRows.length - 1))}
            collapsedProjects={state.collapsedProjects}
            rows={sidebarRows}
          />
        )}

        <div className="flex-1 min-w-0 flex overflow-hidden">
          <ThreadPane
            paneId="primary"
            thread={primaryThread}
            projection={state.primaryThreadId ? state.projections[state.primaryThreadId] ?? null : null}
            active={state.activePane === "primary"}
            vimMode={state.vimMode}
            selectedIndex={state.itemCursorByPane.primary}
            expandedItems={state.expandedItems}
            isSplit={Boolean(state.secondaryThreadId)}
            composerInputRef={primaryComposerRef}
          />

          {state.secondaryThreadId && (
            <ThreadPane
              paneId="secondary"
              thread={secondaryThread}
              projection={state.projections[state.secondaryThreadId] ?? null}
              active={state.activePane === "secondary"}
              vimMode={state.vimMode}
              selectedIndex={state.itemCursorByPane.secondary}
              expandedItems={state.expandedItems}
              isSplit={true}
              composerInputRef={secondaryComposerRef}
            />
          )}
        </div>

        <InspectorDrawer
          open={state.inspectorOpen}
          active={state.activePane === "inspector"}
          tab={state.inspectorTab}
          cursor={state.inspectorCursor}
          threadId={focusedThreadId}
          cwd={focusedCwd}
        />
      </main>

      {/* Toast stack */}
      {state.toasts.length > 0 && (
        <div className="fixed top-3 right-4 z-50 space-y-1.5 pointer-events-none">
          {state.toasts.map((toast) => (
            <div
              key={toast.id}
              className={`px-3 py-1.5 rounded-md border font-mono text-[11px] shadow-lg backdrop-blur-md ${
                toast.tone === "error"
                  ? "bg-[var(--red-soft)] border-[var(--red)]/60 text-[var(--red)]"
                  : toast.tone === "success"
                    ? "bg-[var(--green-soft)] border-[var(--green)]/60 text-[var(--green)]"
                    : toast.tone === "warning"
                      ? "bg-[var(--amber-soft)] border-[var(--amber)]/60 text-[var(--amber)]"
                      : "bg-[var(--bg-elevated)]/95 border-[var(--border)] text-[var(--text-primary)]"
              }`}
            >
              {toast.text}
            </div>
          ))}
        </div>
      )}

      {/* Which-Key floating guide */}
      <WhichKeyOverlay keyState={keyState} />

      {/* Neovim-style Bottom Statusline */}
      <StatusLine
        mode={state.vimMode}
        activePane={state.activePane}
        keyState={keyState}
        thread={focusedThread}
        connection={state.connection}
        theme={state.theme}
        commandText={commandText}
        searchText={state.sidebarSearch}
        onCommandChange={setCommandText}
        onCommandSubmit={(val) => {
          workspaceStore.setVimMode("NORMAL");
          setCommandText("");
          executeExCommand(val);
        }}
        onSearchChange={(val) => workspaceStore.setSidebarSearch(val)}
        onSearchSubmit={() => workspaceStore.setVimMode("NORMAL")}
        onCancelInput={() => {
          if (state.vimMode === "SEARCH") workspaceStore.setSidebarSearch("");
          setCommandText("");
          workspaceStore.setVimMode("NORMAL");
        }}
        onOpenConnection={() => workspaceStore.setActiveModal("connection")}
        onOpenHelp={() => workspaceStore.setActiveModal("help")}
      />

      {/* Overlays & Modals */}
      <FuzzyFinder
        open={state.activeModal === "fuzzy"}
        threads={state.threads}
        projects={state.projects}
        onClose={() => workspaceStore.setActiveModal(null)}
        onSelectThread={(id, split) => workspaceStore.openThread(id, { split, focus: true })}
        onRunCommand={(cmd) => executeExCommand(cmd)}
      />

      <NewThreadModal
        open={state.activeModal === "new-thread" || state.activeModal === "new-worktree"}
        defaultWorktree={state.activeModal === "new-worktree"}
        projects={state.projects}
        onClose={() => workspaceStore.setActiveModal(null)}
      />

      <ModelPickerModal
        open={state.activeModal === "models"}
        serverConfig={state.serverConfig}
        thread={focusedThread}
        onClose={() => workspaceStore.setActiveModal(null)}
      />

      <ConnectionModal
        open={state.activeModal === "connection"}
        connection={state.connection}
        onClose={() => workspaceStore.setActiveModal(null)}
      />

      <RenameThreadModal
        open={state.activeModal === "rename"}
        thread={focusedThread}
        onClose={() => workspaceStore.setActiveModal(null)}
      />

      <HelpModal
        open={state.activeModal === "help"}
        onClose={() => workspaceStore.setActiveModal(null)}
      />
    </div>
  );
};
