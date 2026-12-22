import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ApprovalDecision } from "../protocol/types";
import { createHoldScroll } from "../vim/holdScroll";
import { parseExCommand } from "../vim/commands";
import { INITIAL_KEY_ENGINE_STATE, processNormalKey } from "../vim/keyEngine";
import type { KeyEngineState, PaneId, VimAction } from "../vim/types";
import { LATEST_ROW, deriveThreadExecution, isThreadAttention, useWorkspaceState, workspaceStore } from "../state/store";
import { FuzzyFinder } from "./FuzzyFinder";
import { ErrorBoundary } from "./ErrorBoundary";
import { prewarmPreviewConfig } from "./BrowserPane";
import { InspectorDrawer } from "./InspectorDrawer";
import {
  AddProjectModal,
  ConnectionModal,
  GitBranchModal,
  HelpModal,
  ModelPickerModal,
  MoveWorkspaceModal,
  NewThreadModal,
  RenameThreadModal,
  ThreadSearchModal,
  ThreadTagsModal,
} from "./Modals";
import { Sidebar, buildSidebarRows, computeSnoozeUntil, isThreadSnoozed } from "./Sidebar";
import { Settings } from "./Settings";
import { ThreadGroupModal } from "./ThreadGroupModal";
import { useDevicePreferences, loadPreferences } from "../state/preferences";
import { ThreadDetailsMenu } from "./ThreadDetailsMenu";
import { UsageReport } from "./UsageReport";
import { UsageIndicator } from "./UsageIndicator";
import { StatusLine } from "./StatusLine";
import type { FindHandle } from "./TranscriptFind";
import { ThreadPane } from "./ThreadPane";
import { WhichKeyOverlay } from "./WhichKeyOverlay";
import { buildTranscriptRows, summarizeWorkGroupForYank } from "./transcriptRows";

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "WEBVIEW";
}

export const App: React.FC = () => {
  const state = useWorkspaceState();
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const overlay = viewportWidth < 960;
  useEffect(() => {
    const resize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    resize();
    return () => window.removeEventListener("resize", resize);
  }, []);

  const { sidebarOpen, inspectorOpen, activePane } = state;
  const previous = useRef({ sidebarOpen, inspectorOpen, activePane, overlay: false });
  React.useLayoutEffect(() => {
    const prev = previous.current;
    previous.current = { sidebarOpen, inspectorOpen, activePane, overlay };
    if (!overlay || workspaceStore.getState() !== state) return;
    if (sidebarOpen && inspectorOpen) {
      if (!prev.sidebarOpen || (prev.inspectorOpen && activePane === "sidebar")) {
        workspaceStore.toggleInspector();
        workspaceStore.setActivePane("sidebar");
      } else {
        workspaceStore.toggleSidebar();
        workspaceStore.setActivePane("inspector");
      }
    } else if (sidebarOpen || inspectorOpen) {
      const drawer = sidebarOpen ? "sidebar" : "inspector";
      if (!prev.overlay || !(sidebarOpen ? prev.sidebarOpen : prev.inspectorOpen)) {
        workspaceStore.setActivePane(drawer);
      } else if (prev.activePane === drawer && (activePane === "primary" || activePane === "secondary")) {
        if (sidebarOpen) workspaceStore.toggleSidebar();
        else workspaceStore.toggleInspector();
      }
    }
  }, [overlay, sidebarOpen, inspectorOpen, activePane, state]);

  const closeOverlay = useCallback(() => {
    if (sidebarOpen) workspaceStore.toggleSidebar();
    else if (inspectorOpen) workspaceStore.toggleInspector();
  }, [sidebarOpen, inspectorOpen]);

  const [scroll] = useState(createHoldScroll);
  const [keyState, setKeyState] = useState<KeyEngineState>(INITIAL_KEY_ENGINE_STATE);
  const [commandText, setCommandText] = useState("");
  const [renameThreadId, setRenameThreadId] = useState<string | null>(null);
  const [snoozedShelfOpen, setSnoozedShelfOpen] = useState(false);
  const primaryFind = useRef<FindHandle>(null);
  const secondaryFind = useRef<FindHandle>(null);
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

  const prefs = useDevicePreferences();
  useEffect(()=> { void loadPreferences().catch(()=>workspaceStore.pushToast("Could not load device settings","warning")); },[]);
  useEffect(() => {
    workspaceStore.setSidebarGrouping(prefs.boringSidebarEnabled === true);
  }, [prefs.boringSidebarEnabled]);
  useEffect(() => {
    if (state.connection.status !== "connected") return;
    void prewarmPreviewConfig(state.serverConfig?.environmentId).catch(() => {});
  }, [state.connection.status, state.serverConfig?.environmentId]);
  const threadGroupsEnabled = state.serverConfig?.threadGroupsEnabled === true;
  const groupTintEnabled = prefs.sidebarThreadGroupTint === true;
  const { rows: sidebarRows, indexedThreads } = useMemo(
    () =>
      buildSidebarRows(
        state.projects,
        state.threads,
        state.archivedThreads,
        state.sidebarFilter,
        state.sidebarSearch,
        state.collapsedProjects,
        state.sidebarViewMode,
        state.workingShelfOpen,
        state.settledShelfOpen,
        prefs,
        state.serverConfig?.environmentId,
        threadGroupsEnabled,
        state.collapsedGroups,
        state.primaryThreadId,
        snoozedShelfOpen,
      ),
    [
      state.projects,
      state.threads,
      state.archivedThreads,
      state.sidebarFilter,
      state.sidebarSearch,
      state.collapsedProjects,
      state.sidebarViewMode,
      state.workingShelfOpen,
      state.settledShelfOpen,
      prefs,
      state.serverConfig?.environmentId,
      threadGroupsEnabled,
      state.collapsedGroups,
      state.primaryThreadId,
      snoozedShelfOpen,
    ],
  );

  const primaryThread = workspaceStore.getThreadById(state.primaryThreadId);
  const secondaryThread = workspaceStore.getThreadById(state.secondaryThreadId);
  const primaryProject = primaryThread
    ? state.projects.find((p) => p.id === primaryThread.projectId) ?? null
    : null;
  const primaryFamilyCandidates = useMemo(() => {
    const family = state.primaryThreadId ? state.threadFamilies[state.primaryThreadId] ?? [] : [];
    return [...state.threads, ...state.archivedThreads, ...family];
  }, [state.primaryThreadId, state.threadFamilies, state.threads, state.archivedThreads]);
  const focusedThreadId = workspaceStore.getFocusedThreadId();
  const focusedThread = workspaceStore.getThreadById(focusedThreadId);
  const modalTargetThread =
    (state.modalTargetThreadId ? workspaceStore.getThreadById(state.modalTargetThreadId) : null) ??
    focusedThread;
  const usageKey = "vi3code:usage:" + (state.serverConfig?.environmentId ??
    (state.connection.status === "connected" ? state.connection.httpBaseUrl ?? state.connection.label : "offline"));
  const focusedCwd = workspaceStore.getThreadCwd(focusedThreadId);

  const renameThread = renameThreadId === null ? focusedThread : workspaceStore.getThreadById(renameThreadId);

  const sidebarCursor = Math.min(state.sidebarCursor, Math.max(0, sidebarRows.length - 1));
  const targetThreadFromContext = useCallback(() => {
    const row = state.activePane === "sidebar" ? sidebarRows[sidebarCursor] : null;
    return row?.kind === "thread" ? row.thread : focusedThread;
  }, [state.activePane, sidebarRows, sidebarCursor, focusedThread]);

  const renameFromContext = useCallback((title?: string) => {
    const target = targetThreadFromContext();
    if (!target) return;
    if (title) {
      void workspaceStore.updateThread(target.id, { type: "rename", title });
      workspaceStore.pushToast(`Renamed → ${title}`, "success");
    } else {
      setRenameThreadId(target.id);
      workspaceStore.setActiveModal("rename");
    }
  }, [targetThreadFromContext]);

  useEffect(() => {
    if (state.activeModal !== "rename") setRenameThreadId(null);
    else if (renameThreadId === null) setRenameThreadId(targetThreadFromContext()?.id ?? null);
    else if (!renameThread) workspaceStore.setActiveModal(null);
  }, [state.activeModal, renameThreadId, renameThread, targetThreadFromContext]);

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
      if (parsed.kind === "thread" && parsed.action === "rename") return renameFromContext(parsed.arg);
      if (/^:?rename$/i.test(raw.trim())) return renameFromContext();
      const activeTid = workspaceStore.getFocusedThreadId();
      const cwd = workspaceStore.getThreadCwd(activeTid);
      const backend = workspaceStore.getBackend();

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
        case "browser":
          workspaceStore.openBrowserUrl(parsed.url);
          break;
        case "grep":
          workspaceStore.openGrepInInspector(parsed.query);
          break;
        case "project":
          if (parsed.path) {
            void workspaceStore.addProject(parsed.path);
          } else {
            workspaceStore.setActiveModal("add-project");
          }
          break;
        case "git":
          if (parsed.action === "branches") {
            workspaceStore.setActiveModal("git-branch");
          } else if (parsed.action === "pull" && backend) {
            void backend
              .gitPull(cwd)
              .then(() => workspaceStore.pushToast("Pulled latest changes", "success"))
              .catch((err) =>
                workspaceStore.pushToast(
                  `Pull failed: ${err instanceof Error ? err.message : String(err)}`,
                  "error",
                ),
              );
          } else if (parsed.action === "commit" && backend) {
            void backend
              .gitRunAction(cwd, "commit", parsed.message, activeTid ?? undefined)
              .then((summary) => workspaceStore.pushToast(summary || "Committed changes", "success"))
              .catch((err) =>
                workspaceStore.pushToast(
                  `Commit failed: ${err instanceof Error ? err.message : String(err)}`,
                  "error",
                ),
              );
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
          } else if (parsed.action === "force-stop") {
            void workspaceStore.forceStopThread(activeTid);
          } else if (parsed.action === "snooze") {
            const preset =
              parsed.arg === "3h" || parsed.arg === "tomorrow" || parsed.arg === "1w"
                ? parsed.arg
                : "1h";
            void workspaceStore.snoozeThread(activeTid, computeSnoozeUntil(preset));
          } else if (parsed.action === "wake") {
            void workspaceStore.unsnoozeThread(activeTid);
          } else if (parsed.action === "tag" && parsed.arg) {
            void workspaceStore.setThreadTag(activeTid, parsed.arg, true);
          } else if (parsed.action === "untag" && parsed.arg) {
            void workspaceStore.setThreadTag(activeTid, parsed.arg, false);
          } else if (parsed.action === "move-workspace") {
            workspaceStore.setActiveModal("move-workspace", activeTid);
          } else if (parsed.action === "fork") {
            void workspaceStore.forkThread(activeTid);
          } else if (parsed.action === "delete") {
            if (window.confirm("Delete this thread permanently?")) {
              void workspaceStore.deleteThread(activeTid);
            }
          } else if (parsed.action === "unread") {
            void workspaceStore.updateThread(activeTid, { type: "markUnread" });
            workspaceStore.pushToast("Marked unread", "info");
          } else if (parsed.action === "group") {
            workspaceStore.openThreadGroupModal({ mode: "assign", threadId: activeTid });
          } else if (parsed.action === "ungroup") {
            void workspaceStore.setThreadGroup(activeTid, null);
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
        case "settings":
          workspaceStore.setActiveModal("settings");
          break;
        case "details":
          workspaceStore.setActiveModal("details");
          break;
        case "usage-report":
          workspaceStore.setActiveModal("usage-report");
          break;
        case "usage":
          workspaceStore.setActiveModal("usage");
          break;
        case "voice":
          workspaceStore.toggleVoice();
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
    [state.projects, state.inspectorOpen, state.theme, renameFromContext],
  );

  // Scope motion to the original view, independently of renders from streaming text.
  React.useLayoutEffect(
    () => scroll.cancel,
    [scroll, activePane, focusedThreadId, state.inspectorTab, state.vimMode, state.activeModal],
  );
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    window.addEventListener("keyup", (event) => scroll.release(event.key), options);
    window.addEventListener("blur", scroll.reset, { signal: controller.signal });
    document.addEventListener("visibilitychange", scroll.reset, options);
    window.addEventListener("pointerdown", scroll.cancel, options);
    window.addEventListener("wheel", scroll.cancel, { ...options, passive: true });
    window.addEventListener("focusin", scroll.cancel, options);
    return () => {
      controller.abort();
      scroll.reset();
    };
  }, [scroll]);

  const dispatchVimAction = useCallback(
    (action: VimAction) => {
      const pane = state.activePane;
      if (action.type === "cursor.scroll") {
        const el = document.querySelector<HTMLElement>(`[data-scroll-pane="${pane}"]`);
        if (el) scroll.start(el, action.delta);
        return;
      }
      const paneKey =
        pane === "primary" || pane === "secondary"
          ? pane
          : focusedThreadId && focusedThreadId === state.secondaryThreadId ? "secondary" : "primary";
      const find = paneKey === "primary" ? primaryFind : secondaryFind;
      const activeTid = focusedThreadId;
      const activeProjection = activeTid ? state.projections[activeTid] ?? null : null;
      const activeExecution = deriveThreadExecution(focusedThread, activeProjection);
      const activePendingRequestIds = new Set<string>([
        ...activeExecution.pendingApprovals.map((a) => a.requestId),
        ...activeExecution.pendingUserInputs.map((u) => u.requestId),
      ]);
      const activeItems = activeProjection?.items ?? [];
      const activeRunning = activeExecution.isWorking;
      const activeRunStartedAt =
        activeExecution.activeRun?.workStartedAt ??
        activeExecution.activeRun?.startedAt ??
        activeExecution.activeRun?.requestedAt ??
        focusedThread?.activityRunStartedAt ??
        focusedThread?.latestRunStartedAt ??
        focusedThread?.latestRunRequestedAt ??
        null;
      const activeRunWaiting =
        focusedThread?.status === "waiting" ||
        activeExecution.pendingApprovals.length > 0 ||
        activeExecution.pendingUserInputs.length > 0;
      const activeRows = buildTranscriptRows(
        activeItems,
        state.expandedItems,
        undefined,
        activePendingRequestIds,
        prefs.timestampFormat,
        activeRunning ? { running: true, waiting: activeRunWaiting, startedAt: activeRunStartedAt } : undefined,
      );
      const activeQueued = activeExecution.queuedMessages;
      const totalActiveRows = activeRows.length + activeQueued.length;

      switch (action.type) {
        case "focus.pane": {
          const idx = visiblePaneOrder.indexOf(pane);
          if (action.direction === "left" && idx > 0) {
            workspaceStore.setActivePane(visiblePaneOrder[idx - 1]!);
          } else if (action.direction === "right" && idx >= 0 && idx < visiblePaneOrder.length - 1) {
            workspaceStore.setActivePane(visiblePaneOrder[idx + 1]!);
          } else if (action.direction === "down" || action.direction === "up") {
            const step = action.direction === "up" ? -1 : 1;
            const nextIdx = (idx + step + visiblePaneOrder.length) % visiblePaneOrder.length;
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
            workspaceStore.setSidebarCursor(Math.min(max, Math.max(0, sidebarCursor + action.delta)));
          } else if (pane === "inspector") {
            workspaceStore.setInspectorCursor(Math.max(0, state.inspectorCursor + action.delta));
            const el = document.querySelector<HTMLElement>('[data-scroll-pane="inspector"]');
            el?.scrollBy({ top: action.delta * 48, behavior: "smooth" });
          } else {
            const max = Math.max(0, totalActiveRows - 1);
            const curr = Math.min(max, state.itemCursorByPane[paneKey]);
            const next = Math.min(max, Math.max(0, curr + action.delta));
            if (next === curr) {
              const el = document.querySelector<HTMLElement>(`[data-scroll-pane="${paneKey}"]`);
              if (el) {
                if (action.delta > 0) {
                  const remaining = el.scrollHeight - el.clientHeight - el.scrollTop;
                  if (remaining <= 180) {
                    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
                    workspaceStore.setItemCursor(paneKey, LATEST_ROW);
                  } else {
                    el.scrollBy({ top: action.delta * 120, behavior: "smooth" });
                  }
                } else if (action.delta < 0) {
                  el.scrollBy({ top: action.delta * 120, behavior: "smooth" });
                }
              }
            } else {
              workspaceStore.setItemCursor(paneKey, next);
            }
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
            document.querySelector<HTMLElement>(`[data-scroll-pane="${paneKey}"]`)?.scrollTo({ top: 0 });
          }
          break;
        case "cursor.bottom":
          if (pane === "sidebar") workspaceStore.setSidebarCursor(Math.max(0, sidebarRows.length - 1));
          else if (pane === "inspector") {
            const el = document.querySelector<HTMLElement>('[data-scroll-pane="inspector"]');
            if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
          } else {
            workspaceStore.setItemCursor(paneKey, LATEST_ROW);
            const el = document.querySelector<HTMLElement>(`[data-scroll-pane="${paneKey}"]`);
            if (el) el.scrollTop = el.scrollHeight;
          }
          break;
        case "cursor.halfPage": {
          if (pane === "sidebar") {
            workspaceStore.setSidebarCursor(Math.min(Math.max(0, sidebarRows.length - 1), sidebarCursor + action.direction * 4));
            break;
          }
          const scrollTarget = document.querySelector<HTMLElement>(
            `[data-scroll-pane="${pane === "inspector" ? "inspector" : paneKey}"]`,
          );
          if (scrollTarget) {
            scrollTarget.scrollBy({ top: action.direction * Math.round(scrollTarget.clientHeight * 0.5), behavior: "smooth" });
          }
          break;
        }
        case "cursor.jumpSection": {
          if (pane === "primary" || pane === "secondary") {
            const matches = activeRows
              .map((row, idx) => ({ row, idx }))
              .filter(({ row }) => {
                if (action.kind === "message") {
                  return row.kind === "item" && (row.item.type === "user_message" || row.item.type === "assistant_message");
                }
                if (action.kind === "tool") {
                  return (
                    row.kind === "workgroup" ||
                    (row.kind === "item" &&
                      (row.item.type === "command_execution" || row.item.type === "file_change" || row.item.type === "dynamic_tool"))
                  );
                }
                if (action.kind === "error") {
                  return (
                    row.kind === "item" &&
                    (row.item.type === "error" ||
                      row.item.type === "approval_request" ||
                      row.item.type === "user_input_request" ||
                      row.item.type === "secret_request")
                  );
                }
                return true;
              });
            if (matches.length === 0) break;
            const curr = Math.min(Math.max(0, activeRows.length - 1), state.itemCursorByPane[paneKey]);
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
            const row = sidebarRows[sidebarCursor];
            if (row?.kind === "project") {
              workspaceStore.toggleProjectCollapsed(
                row.project.id,
                action.type === "fold.close" ? true : action.type === "fold.open" ? false : undefined,
              );
            } else if (row?.kind === "group") {
              workspaceStore.toggleGroupCollapsed(
                row.groupKey,
                action.type === "fold.close" ? true : action.type === "fold.open" ? false : undefined,
              );
            } else if (row?.kind === "shelf") {
              if (row.shelf === "snoozed") {
                setSnoozedShelfOpen((prev) =>
                  action.type === "fold.open" ? true : action.type === "fold.close" ? false : !prev,
                );
              } else {
                workspaceStore.toggleSidebarShelf(
                  row.shelf,
                  action.type === "fold.open" ? true : action.type === "fold.close" ? false : undefined,
                );
              }
            } else if (row?.kind === "thread" && action.type === "fold.open") {
              workspaceStore.openThread(row.thread.id, { focus: true });
            }
          } else if (pane === "inspector" && state.inspectorTab === "terminal" && action.type === "fold.toggle") {
            workspaceStore.requestFocusTerminal();
          } else if (pane === "primary" || pane === "secondary") {
            const clampedIdx = Math.min(Math.max(0, totalActiveRows - 1), state.itemCursorByPane[paneKey]);
            if (clampedIdx >= activeRows.length) {
              const qm = activeQueued[clampedIdx - activeRows.length];
              if (qm && activeTid && (action.type === "fold.toggle" || action.type === "fold.open")) {
                workspaceStore.requestEditQueuedRun(activeTid, qm.runId);
              }
              break;
            }
            const row = activeRows[clampedIdx];
            if (!row) break;
            if (row.kind === "workgroup") {
              // Keep the cursor on the header when expanding the last group.
              workspaceStore.setItemCursor(paneKey, clampedIdx);
              workspaceStore.toggleItemExpanded(
                row.id,
                action.type === "fold.open" ? true : action.type === "fold.close" ? false : undefined,
              );
            } else if (action.type === "fold.close" && row.nested && !state.expandedItems[row.item.id] && row.parentGroupId) {
              // Neovim-style nested zc: closing an already-folded child folds its parent workgroup
              const parentIdx = activeRows.findIndex((r) => r.id === row.parentGroupId);
              workspaceStore.toggleItemExpanded(row.parentGroupId, false);
              if (parentIdx >= 0) workspaceStore.setItemCursor(paneKey, parentIdx);
            } else {
              workspaceStore.toggleItemExpanded(
                row.item.id,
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
          const row = sidebarRows[sidebarCursor];
          if (row?.kind === "project") {
            workspaceStore.toggleProjectCollapsed(row.project.id);
          } else if (row?.kind === "group") {
            workspaceStore.toggleGroupCollapsed(row.groupKey);
          } else if (row?.kind === "shelf") {
            if (row.shelf === "snoozed") setSnoozedShelfOpen((prev) => !prev);
            else workspaceStore.toggleSidebarShelf(row.shelf);
          } else if (row?.kind === "thread") {
            workspaceStore.openThread(row.thread.id, { split: action.split, focus: true });
          }
          break;
        }
        case "sidebar.toggle":
          workspaceStore.toggleSidebar();
          break;
        case "sidebar.cycleFilter":
          workspaceStore.cycleSidebarFilter(action.direction ?? 1);
          break;
        case "sidebar.toggleViewMode":
          workspaceStore.toggleSidebarViewMode();
          break;
        case "thread.new":
          workspaceStore.setActiveModal(action.worktree ? "new-worktree" : "new-thread");
          break;
        case "thread.pinToggle": {
          const t = targetThreadFromContext();
          if (t) void workspaceStore.updateThread(t.id, { type: "pin", pinned: !t.pinnedAt });
          break;
        }
        case "thread.settleToggle": {
          const t = targetThreadFromContext();
          if (t) {
            void workspaceStore.updateThread(t.id, { type: "settle", settled: !t.settledAt });
            workspaceStore.pushToast(t.settledAt ? "Thread unsettled" : "Thread settled", "success");
          }
          break;
        }
        case "thread.snoozeToggle": {
          const t = targetThreadFromContext();
          if (t) {
            if (isThreadSnoozed(t)) {
              void workspaceStore.unsnoozeThread(t.id);
            } else {
              void workspaceStore.snoozeThread(t.id, computeSnoozeUntil("1h"));
            }
          }
          break;
        }
        case "thread.archive": {
          const t = targetThreadFromContext();
          if (t) {
            void workspaceStore.updateThread(t.id, { type: "archive", archived: !t.archivedAt });
            workspaceStore.pushToast(t.archivedAt ? "Thread restored" : "Thread archived", "info");
          }
          break;
        }
        case "thread.fork": {
          const t = targetThreadFromContext();
          if (t) void workspaceStore.forkThread(t.id);
          break;
        }
        case "thread.delete": {
          const t = targetThreadFromContext();
          if (t && window.confirm(`Delete thread "${t.title}"?`)) {
            void workspaceStore.deleteThread(t.id);
          }
          break;
        }
        case "thread.markUnread": {
          const t = targetThreadFromContext();
          if (t) {
            void workspaceStore.updateThread(t.id, { type: "markUnread" });
            workspaceStore.pushToast("Marked unread", "info");
          }
          break;
        }
        case "thread.rename":
          renameFromContext();
          break;
        case "thread.group": {
          const row = state.activePane === "sidebar" ? sidebarRows[sidebarCursor] : null;
          if (row?.kind === "group") {
            workspaceStore.openThreadGroupModal({ mode: "edit", group: row.group });
          } else {
            const t = targetThreadFromContext();
            if (t) workspaceStore.openThreadGroupModal({ mode: "assign", threadId: t.id });
          }
          break;
        }
        case "thread.ungroup": {
          const t = targetThreadFromContext();
          if (t?.group) void workspaceStore.setThreadGroup(t.id, null);
          break;
        }
        case "thread.stop":
          if (focusedThreadId) void workspaceStore.stopThread(focusedThreadId);
          break;
        case "thread.yank": {
          const clampedIdx = Math.min(Math.max(0, totalActiveRows - 1), state.itemCursorByPane[paneKey]);
          if (clampedIdx >= activeRows.length) {
            const qm = activeQueued[clampedIdx - activeRows.length];
            if (qm) void workspaceStore.copyMessage(qm.text);
            break;
          }
          const row = activeRows[clampedIdx];
          if (!row) break;
          const text =
            row.kind === "workgroup"
              ? summarizeWorkGroupForYank(row.group)
              : "text" in row.item && typeof row.item.text === "string"
                ? row.item.text
                : "markdown" in row.item && typeof row.item.markdown === "string"
                  ? row.item.markdown
                  : "output" in row.item && typeof row.item.output === "string"
                    ? row.item.output
                    : "diffStr" in row.item && typeof row.item.diffStr === "string"
                      ? row.item.diffStr
                      : JSON.stringify(row.item, null, 2);
          void workspaceStore.copyMessage(text);
          break;
        }
        case "thread.approve":
        case "thread.decline": {
          if (!focusedThreadId) break;
          const livePendingId = activeExecution.pendingApprovals.find(
            (a) => a.responseCapability === "live",
          )?.requestId;
          const fallbackItem = activeItems.find(
            (i) => i.type === "approval_request" && (i.status === "waiting" || i.status === "running"),
          );
          const requestId =
            livePendingId ??
            (fallbackItem && fallbackItem.type === "approval_request" ? fallbackItem.requestId : null);
          if (requestId) {
            const decision: ApprovalDecision = action.type === "thread.approve" ? "accept" : "decline";
            void workspaceStore.respondToRequest(focusedThreadId, requestId, decision);
          }
          break;
        }
        case "thread.voiceToggle":
          workspaceStore.toggleVoice();
          break;
        case "mode.insert": {
          if (pane === "inspector") {
            if (state.inspectorTab === "terminal") {
              workspaceStore.requestFocusTerminal();
            } else if (state.inspectorTab === "browser") {
              document
                .querySelector<HTMLInputElement>('section[aria-label="Browser preview"] input[aria-label="Address"]')
                ?.focus();
            }
            break;
          }
          const ref = paneKey === "secondary" ? secondaryComposerRef : primaryComposerRef;
          const el = ref.current;
          if (!el) break;
          el.focus();
          const pos = action.position === "start" ? 0 : el.value.length;
          el.setSelectionRange(pos, pos);
          break;
        }
        case "mode.normal":
          find.current?.close();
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
          workspaceStore.nextInspectorTab(1);
          break;
        case "inspector.prevTab":
          workspaceStore.nextInspectorTab(-1);
          break;
        case "inspector.grep":
          workspaceStore.openGrepInInspector();
          break;
        case "modal.open":
          if (action.modal === "thread-tags" || action.modal === "move-workspace") {
            workspaceStore.setActiveModal(action.modal, targetThreadFromContext()?.id ?? null);
          } else {
            workspaceStore.setActiveModal(action.modal);
          }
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
        case "search.transcript":
          find.current?.open();
          break;
        case "search.next":
          if (pane === "primary" || pane === "secondary") find.current?.next(action.direction);
          break;
      }
    },
    [
      scroll,
      state.activePane,
      targetThreadFromContext,
      renameFromContext,
      state.secondaryThreadId,
      state.projections,
      sidebarCursor,
      state.inspectorCursor,
      state.itemCursorByPane,
      state.expandedItems,
      state.threads,
      state.sidebarOpen,
      state.inspectorTab,
      visiblePaneOrder,
      indexedThreads,
      sidebarRows,
      focusedThreadId,
      focusedThread,
      prefs.timestampFormat,
    ],
  );

  useEffect(() => {
    if (!keyState.pendingKeys && !keyState.countBuffer) return;
    const reset = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest("[data-which-key]"))) {
        setKeyState(INITIAL_KEY_ENGINE_STATE);
      }
    };
    window.addEventListener("pointerdown", reset, true);
    return () => window.removeEventListener("pointerdown", reset, true);
  }, [keyState]);

  // Global Vim key listener
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat && scroll.isPressed(event.key)) {
        event.preventDefault();
        return;
      }
      if (!["J", "K", "Shift"].includes(event.key)) scroll.cancel();
      if (state.activeModal !== null) {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          workspaceStore.setActiveModal(null);
          setKeyState(INITIAL_KEY_ENGINE_STATE);
        }
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === ",") {
        event.preventDefault();
        workspaceStore.setActiveModal("settings");
        setKeyState(INITIAL_KEY_ENGINE_STATE);
        return;
      }
      if (state.vimMode === "COMMAND" || state.vimMode === "SEARCH") return;

      const inTerminal = event.target instanceof HTMLElement && Boolean(event.target.closest(".xterm"));
      if (inTerminal) {
        // Let xterm's custom key handler pass Escape to shell TUIs and handle Shift+Esc / Ctrl+\ Ctrl+n / Ctrl+h
        return;
      }

      const inWebview =
        event.target instanceof HTMLElement &&
        (event.target.tagName === "WEBVIEW" || Boolean(event.target.closest("webview")));
      if (inWebview) {
        if ((event.shiftKey || event.altKey) && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          (document.activeElement as HTMLElement | null)?.blur?.();
          workspaceStore.setVimMode("NORMAL");
          workspaceStore.setActivePane("inspector");
          setKeyState(INITIAL_KEY_ENGINE_STATE);
          return;
        }
        if (event.ctrlKey && !event.altKey && event.key.toLowerCase() === "h") {
          event.preventDefault();
          event.stopPropagation();
          (document.activeElement as HTMLElement | null)?.blur?.();
          workspaceStore.setVimMode("NORMAL");
          workspaceStore.setActivePane(workspaceStore.getState().lastThreadPane);
          setKeyState(INITIAL_KEY_ENGINE_STATE);
          return;
        }
        return;
      }

      // Global Alt+v toggles voice dictation from BOTH Normal and Insert modes (outside terminal/webview)
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key?.toLowerCase() === "v") {
        event.preventDefault();
        event.stopPropagation();
        workspaceStore.toggleVoice();
        setKeyState(INITIAL_KEY_ENGINE_STATE);
        return;
      }

      if (state.vimMode === "INSERT" || isEditableElement(event.target)) {
        if (event.key === "Escape" || (event.ctrlKey && event.key === "[")) {
          event.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur?.();
          workspaceStore.setVimMode("NORMAL");
          setKeyState(INITIAL_KEY_ENGINE_STATE);
        }
        return;
      }

      if (overlay && (sidebarOpen || inspectorOpen) && state.vimMode === "NORMAL" && event.key === "Escape") {
        if (keyState.pendingKeys || keyState.countBuffer) {
          event.preventDefault();
          setKeyState(INITIAL_KEY_ENGINE_STATE);
          return;
        }
        event.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
        closeOverlay();
        setKeyState(INITIAL_KEY_ENGINE_STATE);
        return;
      }

      // A selection takes precedence over the normal-mode Stop binding.
      if (event.ctrlKey && event.key === "c" && window.getSelection()?.toString()) {
        setKeyState(INITIAL_KEY_ENGINE_STATE);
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
  }, [scroll, keyState, state.vimMode, state.activePane, state.activeModal, dispatchVimAction, overlay, sidebarOpen, inspectorOpen, closeOverlay]);

  return (
    <div className="h-dvh w-dvw flex flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Main Orca-inspired Split Workspace */}
      <main className="relative flex-1 min-h-0 flex overflow-hidden">
        {overlay && (sidebarOpen || inspectorOpen) && (
          <button
            aria-label="Close drawer"
            className="absolute inset-0 bg-black/40 z-20"
            onClick={closeOverlay}
          />
        )}
        {state.sidebarOpen && (
          <Sidebar
            overlay={overlay}
            viewMode={state.sidebarViewMode}
            projects={state.projects}
            threads={state.threads}
            archivedThreads={state.archivedThreads}
            primaryThreadId={state.primaryThreadId}
            secondaryThreadId={state.secondaryThreadId}
            active={state.activePane === "sidebar"}
            filter={state.sidebarFilter}
            search={state.sidebarSearch}
            cursor={sidebarCursor}
            collapsedProjects={state.collapsedProjects}
            hostname={state.serverConfig?.hostname}
            rows={sidebarRows}
            threadGroupsEnabled={threadGroupsEnabled}
            groupTintEnabled={groupTintEnabled}
            olderSettled={state.olderSettled}
            loadingOlderSettled={state.loadingOlderSettled}
            onToggleSnoozedShelf={() => setSnoozedShelfOpen((prev) => !prev)}
          />
        )}

        <div className="flex-1 min-w-0 flex overflow-hidden">
          <ThreadPane
            paneId="primary"
            thread={primaryThread}
            project={primaryProject}
            projection={state.primaryThreadId ? state.projections[state.primaryThreadId] ?? null : null}
            active={state.activePane === "primary"}
            vimMode={state.vimMode}
            selectedIndex={state.itemCursorByPane.primary}
            expandedItems={state.expandedItems}
            isSplit={Boolean(state.secondaryThreadId)}
            isLeftmostHeader={!state.sidebarOpen || overlay}
            isRightmostHeader={!state.secondaryThreadId && (!state.inspectorOpen || overlay)}
            contextRailOpen={state.contextRailOpen}
            hostname={state.serverConfig?.hostname}
            availableEditors={state.serverConfig?.availableEditors}
            familyCandidates={primaryFamilyCandidates}
            secondaryThreadId={state.secondaryThreadId}
            findRef={primaryFind}
            composerInputRef={primaryComposerRef}
          />

          {state.secondaryThreadId && (
            <ThreadPane
              paneId="secondary"
              thread={secondaryThread}
              project={state.projects.find(p => p.id === secondaryThread?.projectId)}
              projection={state.projections[state.secondaryThreadId] ?? null}
              active={state.activePane === "secondary"}
              vimMode={state.vimMode}
              selectedIndex={state.itemCursorByPane.secondary}
              expandedItems={state.expandedItems}
              isSplit={true}
              isRightmostHeader={!state.inspectorOpen || overlay}
              findRef={secondaryFind}
              composerInputRef={secondaryComposerRef}
            />
          )}
        </div>

        <InspectorDrawer
          overlay={overlay}
          open={state.inspectorOpen}
          active={state.activePane === "inspector"}
          tab={state.inspectorTab}
          cursor={state.inspectorCursor}
          threadId={focusedThreadId}
          cwd={focusedCwd}
          environmentId={state.serverConfig?.environmentId}
          fileToOpen={state.inspectorFileToOpen}
          filesMode={state.inspectorFilesMode}
          grepQuery={state.inspectorGrepQuery}
          browserPendingUrl={state.browserPendingUrl}
        />
      </main>

      {/* Toast stack — offset below 52px Desktop titlebar so it never sits under the OS close button */}
      {state.toasts.length > 0 && (
        <div role="status" className="fixed top-[62px] right-4 z-50 max-w-[min(420px,90vw)] space-y-1.5 pointer-events-none">
          {state.toasts.map((toast) => (
            <div
              key={toast.id}
              className={`px-3 py-2 rounded-lg border text-xs shadow-lg bg-[var(--bg-elevated)] [overflow-wrap:anywhere] ${
                toast.tone === "error"
                  ? "border-[var(--red)]/60 text-[var(--red)]"
                  : toast.tone === "success"
                    ? "border-[var(--green)]/60 text-[var(--green)]"
                    : toast.tone === "warning"
                      ? "border-[var(--amber)]/60 text-[var(--amber)]"
                      : "bg-[var(--bg-elevated)]/95 border-[var(--border)] text-[var(--text-primary)]"
              }`}
            >
              {toast.text}
            </div>
          ))}
        </div>
      )}

      {/* Which-Key floating guide */}
      <WhichKeyOverlay keyState={keyState} onKey={key => {
        const result = processNormalKey(keyState, {
          key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
        }, state.activePane);
        setKeyState(result.state);
        if (result.action) dispatchVimAction(result.action);
      }} />

      {/* Neovim-style Bottom Statusline */}
      <StatusLine
        usage={(state.connection.status === "connected" || state.activeModal === "usage") && (
          <UsageIndicator key={usageKey} storageKey={usageKey}
            backend={state.connection.status === "connected" ? workspaceStore.getBackend() : null}
            config={state.connection.status === "connected" ? state.serverConfig : null} thread={focusedThread}
            open={state.activeModal === "usage"} />
        )}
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
      <ErrorBoundary
        inline
        fallbackTitle="Dialog crashed"
        onReset={() => workspaceStore.setActiveModal(null)}
      >
        <FuzzyFinder
          open={state.activeModal === "fuzzy"}
          threads={state.threads}
          projects={state.projects}
          threadGroupsEnabled={threadGroupsEnabled}
          onClose={() => workspaceStore.setActiveModal(null)}
          onSelectThread={(id, split) => workspaceStore.openThread(id, { split, focus: true })}
          onRunCommand={(cmd) => executeExCommand(cmd)}
        />

        <NewThreadModal
          open={state.activeModal === "new-thread" || state.activeModal === "new-worktree"}
          defaultWorktree={state.activeModal === "new-worktree"}
          projects={state.projects}
          group={state.newThreadGroup}
          onClose={() => workspaceStore.setActiveModal(null)}
        />

        {state.activeModal === "thread-group" && (
          <ThreadGroupModal
            request={state.groupModalRequest}
            threads={state.threads}
            threadGroupsEnabled={threadGroupsEnabled}
            onClose={() => workspaceStore.setActiveModal(null)}
          />
        )}

        <ModelPickerModal
          open={state.activeModal === "models"}
          serverConfig={state.serverConfig}
          thread={focusedThread}
          onClose={() => workspaceStore.setActiveModal(null)}
        />

        {state.activeModal === "usage-report" && (
          <UsageReport
            key={usageKey}
            backend={state.connection.status === "connected" ? workspaceStore.getBackend() : null}
            providers={state.liveUsage ?? state.serverConfig?.usageProviders ?? []}
          />
        )}
        {state.activeModal==="details" && <ThreadDetailsMenu/>}
        {(state.activeModal==="settings" || state.activeModal==="automations") && <Settings state={state}/>}
        <ConnectionModal
          open={state.activeModal === "connection"}
          connection={state.connection}
          onClose={() => workspaceStore.setActiveModal(null)}
        />

        <RenameThreadModal
          open={state.activeModal === "rename"}
          thread={renameThread}
          onClose={() => workspaceStore.setActiveModal(null)}
        />

        <AddProjectModal
          open={state.activeModal === "add-project"}
          onClose={() => workspaceStore.setActiveModal(null)}
        />

        <GitBranchModal
          open={state.activeModal === "git-branch"}
          cwd={focusedCwd}
          onClose={() => workspaceStore.setActiveModal(null)}
        />

        <ThreadSearchModal
          open={state.activeModal === "thread-search"}
          onClose={() => workspaceStore.setActiveModal(null)}
        />

        <ThreadTagsModal
          open={state.activeModal === "thread-tags"}
          thread={modalTargetThread}
          allThreads={state.threads}
          onClose={() => workspaceStore.setActiveModal(null)}
        />

        <MoveWorkspaceModal
          open={state.activeModal === "move-workspace"}
          thread={modalTargetThread}
          projects={state.projects}
          onClose={() => workspaceStore.setActiveModal(null)}
        />

        <HelpModal
          open={state.activeModal === "help"}
          onClose={() => workspaceStore.setActiveModal(null)}
        />
      </ErrorBoundary>
    </div>
  );
};
