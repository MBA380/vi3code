import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AlertTriangle, RefreshCw, X } from "lucide-react";
import type { ApprovalDecision, ThreadShell } from "../protocol/types";
import { createHoldScroll } from "../vim/holdScroll";
import { parseExCommand } from "../vim/commands";
import { INITIAL_KEY_ENGINE_STATE, processNormalKey } from "../vim/keyEngine";
import type { KeyEngineState, PaneId, VimAction } from "../vim/types";
import { LATEST_ROW, isThreadAttention, loadSavedRemoteConfig, useWorkspaceState, workspaceStore } from "../state/store";
import {
  getNotificationSettings,
  nextNotificationTag,
  playNotificationChime,
  shouldNotifyTransition,
  subscribeNotificationSettings,
  toggleNotificationsMuted,
  updateUnreadBadge,
} from "../state/notifications";
import {
  planForwardNavigation,
  registerSettleAndAdvanceHandler,
  withSettlingGuard,
} from "../state/settleAndAdvance";
import {
  deferClosedView,
  planNextReopen,
  rememberClosedView,
  removeClosedView,
  type ClosedView,
} from "../state/closedViews";
import {
  dismissVersionSkew,
  evaluateVersionSkew,
  formatServerUpdateInstructions,
  isVersionSkewDismissed,
} from "../state/versionSkew";
import { prewarmPreviewConfig } from "../protocol/previewConfig";
import { ErrorBoundary } from "./ErrorBoundary";
import { Sidebar, buildSidebarRows, computeSnoozeUntil, isThreadSnoozed } from "./Sidebar";
import { useDevicePreferences, loadPreferences } from "../state/preferences";
import { UsageIndicator } from "./UsageIndicator";
import { StatusLine } from "./StatusLine";
import { UpdateNotification } from "./UpdateNotification";
import {
  checkForUpdate,
  clearDismissedUpdateVersion,
  dismissUpdateVersion,
  getDismissedUpdateVersion,
  isUpdateCheckEnabled,
  type UpdateInfo,
} from "../protocol/updateChecker";
import type { FindHandle } from "./TranscriptFind";
import type { ComposerEditorElement } from "./InlineComposerEditor";
import { ThreadPane, type TranscriptNavigation } from "./ThreadPane";
import { WhichKeyOverlay } from "./WhichKeyOverlay";
import { moveRow, nextMatch, parentIndex, rowElement, sidebarKey, transcriptJump, viewportRow } from "../vim/navigation";
import type { InspectorNavigation } from "./InspectorDrawer";
import { summarizeWorkGroupForYank } from "./transcriptRows";

const LazyInspectorDrawer = React.lazy(() =>
  import("./InspectorDrawer").then((m) => ({ default: m.InspectorDrawer })),
);
const LazyFuzzyFinder = React.lazy(() =>
  import("./FuzzyFinder").then((m) => ({ default: m.FuzzyFinder })),
);
const LazyThreadGroupModal = React.lazy(() =>
  import("./ThreadGroupModal").then((m) => ({ default: m.ThreadGroupModal })),
);
const LazyUsageReport = React.lazy(() =>
  import("./UsageReport").then((m) => ({ default: m.UsageReport })),
);
const LazyThreadDetailsMenu = React.lazy(() =>
  import("./ThreadDetailsMenu").then((m) => ({ default: m.ThreadDetailsMenu })),
);
const LazySidebarRowLayoutModal = React.lazy(() =>
  import("./SidebarRowLayoutModal").then((m) => ({ default: m.SidebarRowLayoutModal })),
);
const LazySettings = React.lazy(() =>
  import("./Settings").then((m) => ({ default: m.Settings })),
);

const loadModals = () => import("./Modals");
const LazyNewThreadModal = React.lazy(() =>
  loadModals().then((m) => ({ default: m.NewThreadModal })),
);
const LazyModelPickerModal = React.lazy(() =>
  loadModals().then((m) => ({ default: m.ModelPickerModal })),
);
const LazyConnectionModal = React.lazy(() =>
  loadModals().then((m) => ({ default: m.ConnectionModal })),
);
const LazyRenameThreadModal = React.lazy(() =>
  loadModals().then((m) => ({ default: m.RenameThreadModal })),
);
const LazyConfirmDeleteThreadModal = React.lazy(() =>
  loadModals().then((m) => ({ default: m.ConfirmDeleteThreadModal })),
);
const LazyAddProjectModal = React.lazy(() =>
  loadModals().then((m) => ({ default: m.AddProjectModal })),
);
const LazyGitBranchModal = React.lazy(() =>
  loadModals().then((m) => ({ default: m.GitBranchModal })),
);
const LazyThreadSearchModal = React.lazy(() =>
  loadModals().then((m) => ({ default: m.ThreadSearchModal })),
);
const LazyThreadTagsModal = React.lazy(() =>
  loadModals().then((m) => ({ default: m.ThreadTagsModal })),
);
const LazyMoveWorkspaceModal = React.lazy(() =>
  loadModals().then((m) => ({ default: m.MoveWorkspaceModal })),
);
const LazyHelpModal = React.lazy(() =>
  loadModals().then((m) => ({ default: m.HelpModal })),
);

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "WEBVIEW";
}

function SplitDivider({ ratio }: { ratio: number }) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize split panes"
      aria-valuemin={25}
      aria-valuemax={75}
      aria-valuenow={Math.round(ratio * 100)}
      tabIndex={0}
      title="Drag to resize · Double-click to equalize"
      className="group flex w-1.5 shrink-0 touch-none cursor-col-resize items-center justify-center bg-[var(--bg-sidebar)] hover:bg-[var(--accent-soft)] focus-visible:bg-[var(--accent-soft)] focus-visible:outline-none"
      onPointerDown={event => {
        if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const handle = event.currentTarget;
        if (!handle.hasPointerCapture(event.pointerId)) return;
        const bounds = handle.parentElement!.getBoundingClientRect();
        const width = bounds.width - handle.offsetWidth;
        if (width > 0) workspaceStore.setSplitRatio((event.clientX - bounds.left - handle.offsetWidth / 2) / width);
      }}
      onDoubleClick={() => workspaceStore.equalizeSplits()}
      onKeyDown={event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        event.stopPropagation();
        workspaceStore.setSplitRatio(ratio + (event.key === "ArrowRight" ? 0.05 : -0.05));
      }}
    >
      <span className="h-8 w-0.5 rounded-full bg-[var(--border)] group-hover:bg-[var(--accent)] group-focus-visible:bg-[var(--accent)]" />
    </div>
  );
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
  const workspace = useRef<HTMLElement>(null);
  const previous = useRef({ sidebarOpen, inspectorOpen, activePane, overlay: false });
  React.useLayoutEffect(() => {
    const prev = previous.current;
    previous.current = { sidebarOpen, inspectorOpen, activePane, overlay };
    if (!overlay) return;
    const current = workspaceStore.getState();
    if (
      current.sidebarOpen !== sidebarOpen ||
      current.inspectorOpen !== inspectorOpen ||
      current.activePane !== activePane
    ) {
      return;
    }
    if (!prev.overlay && (activePane === "primary" || activePane === "secondary")) {
      if (sidebarOpen) workspaceStore.toggleSidebar();
      if (inspectorOpen) workspaceStore.toggleInspector();
      return;
    }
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
  }, [overlay, sidebarOpen, inspectorOpen, activePane]);

  const closeOverlay = useCallback(() => {
    if (sidebarOpen) workspaceStore.toggleSidebar();
    else if (inspectorOpen) workspaceStore.toggleInspector();
  }, [sidebarOpen, inspectorOpen]);

  const [scroll] = useState(createHoldScroll);
  const [keyState, setKeyState] = useState<KeyEngineState>(INITIAL_KEY_ENGINE_STATE);
  const [commandText, setCommandText] = useState("");
  const [renameThreadId, setRenameThreadId] = useState<string | null>(null);
  const [snoozedShelfOpen, setSnoozedShelfOpen] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null);
  const [updateBannerVisible, setUpdateBannerVisible] = useState(false);
  const [dismissedSkewKey, setDismissedSkewKey] = useState<string>("");
  const notifSettings = useSyncExternalStore(
    subscribeNotificationSettings,
    getNotificationSettings,
  );
  const prevThreadStatusRef = useRef<Map<string, { status: string; pendingRuntimeRequest: boolean }>>(new Map());
  const prevConnKeyRef = useRef<string>("");
  const replayingJumpRef = useRef(false);
  const lastJumpKeyRef = useRef<string>("");
  const [inspectorEverOpened, setInspectorEverOpened] = useState(inspectorOpen);
  useEffect(() => {
    if (inspectorOpen) setInspectorEverOpened(true);
  }, [inspectorOpen]);
  const toggleSnoozedShelf = useCallback(() => setSnoozedShelfOpen((prev) => !prev), []);
  const primaryNavigation = useRef<TranscriptNavigation>(null);
  const secondaryNavigation = useRef<TranscriptNavigation>(null);
  const inspectorNavigation = useRef<InspectorNavigation>(null);
  const searchOrigin = useRef<{ pane: PaneId; open: boolean; cursor: number; query: string } | null>(null);
  const primaryFind = useRef<FindHandle>(null);
  const secondaryFind = useRef<FindHandle>(null);
  const primaryComposerRef = useRef<ComposerEditorElement | null>(null);
  const secondaryComposerRef = useRef<ComposerEditorElement | null>(null);

  const edgeNonce = state.edgeHint?.nonce;
  const [expiredHint, setExpiredHint] = useState<number>();
  useEffect(() => {
    if (edgeNonce === undefined) return;
    const timer = window.setTimeout(() => setExpiredHint(edgeNonce), 1300);
    return () => window.clearTimeout(timer);
  }, [edgeNonce]);
  const edgeHint = expiredHint === edgeNonce ? null : state.edgeHint;

  // Sidebar and ThreadPane own their roots. Keep the spatial metadata on those same elements.
  React.useLayoutEffect(() => {
    const sidebar = workspace.current?.querySelector<HTMLElement>('[data-pane="sidebar"]');
    if (sidebar) {
      sidebar.dataset.region = "sidebar-list";
      sidebar.dataset.multiPane = "true";
      if (activePane === "sidebar" && edgeHint) sidebar.dataset.edgeHit = edgeHint.side;
      else delete sidebar.dataset.edgeHit;
    }
    for (const pane of ["primary", "secondary"]) {
      const root = workspace.current?.querySelector<HTMLElement>(`[data-pane="${pane}"]`);
      if (root) root.dataset.region = activePane === pane ? state.activeRegion : "transcript";
    }
  }, [activePane, state.activeRegion, sidebarOpen, state.primaryThreadId, state.secondaryThreadId, edgeHint]);

  React.useLayoutEffect(() => {
    const request = state.focusRequest;
    if (!request || request.pane !== activePane || workspaceStore.getState().activeModal) return;
    if (activePane !== "primary" && activePane !== "secondary") return;
    const composer = activePane === "primary" ? primaryComposerRef.current : secondaryComposerRef.current;
    if (request.region === "composer" && composer && !composer.disabled) {
      // Native focus restores the textarea's selection. Only explicit i/I actions reposition it.
      composer.focus({ preventScroll: true });
    } else if (request.region === "transcript" || request.region === "composer") {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      workspaceStore.setActiveRegion("transcript");
      if (workspaceStore.getState().vimMode !== "NORMAL") workspaceStore.setVimMode("NORMAL");
    }
  }, [activePane, state.focusRequest]);

  const trackComposerFocus = (event: React.FocusEvent, focused: boolean) => {
    const pane = event.target === primaryComposerRef.current ? "primary"
      : event.target === secondaryComposerRef.current ? "secondary" : null;
    const current = workspaceStore.getState();
    if (pane && current.activePane === pane && (focused || current.activeRegion === "composer")) {
      workspaceStore.setActiveRegion(focused ? "composer" : "transcript");
    }
  };

  // Handle pane escapes before input, xterm and local Vim bindings can consume them.
  useEffect(() => {
    const escapePane = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.shiftKey || event.metaKey ||
          event.altKey === event.ctrlKey || event.getModifierState("AltGraph")) return;
      const current = workspaceStore.getState();
      if (current.activeModal || current.vimMode === "COMMAND" || current.vimMode === "SEARCH") return;
      const key = event.key.toLowerCase();
      const composer = current.activePane === "primary" ? primaryComposerRef.current
        : current.activePane === "secondary" ? secondaryComposerRef.current : null;
      if (event.ctrlKey && (current.vimMode !== "INSERT" || !composer || event.target !== composer)) return;
      const direction = event.altKey && event.code === "KeyH" ? "left"
        : event.altKey && event.code === "KeyL" ? "right"
        : key === "h" ? "left" : key === "l" ? "right" : null;
      if (!direction && !(event.ctrlKey && key === "k")) return;
      event.preventDefault();
      event.stopPropagation();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      workspaceStore.setVimMode("NORMAL");
      setKeyState(INITIAL_KEY_ENGINE_STATE);
      scroll.reset();
      if (direction) workspaceStore.focusDirection(direction);
      else workspaceStore.setActiveRegion("transcript");
    };
    window.addEventListener("keydown", escapePane, true);
    return () => window.removeEventListener("keydown", escapePane, true);
  }, [scroll]);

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
    if (!isUpdateCheckEnabled()) return;
    const controller = new AbortController();
    void checkForUpdate({ signal: controller.signal }).then((result) => {
      if (controller.signal.aborted || result.status !== "available") return;
      setAvailableUpdate(result.update);
      if (getDismissedUpdateVersion() !== result.update.latestVersion) {
        setUpdateBannerVisible(true);
      }
    });
    return () => controller.abort();
  }, []);

  const handleManualUpdateCheck = useCallback(async () => {
    const result = await checkForUpdate({ force: true });
    if (result.status === "available") {
      clearDismissedUpdateVersion();
      setAvailableUpdate(result.update);
      setUpdateBannerVisible(true);
      workspaceStore.pushToast(`Update available: ${result.update.tagName}`, "info");
    } else if (result.status === "up-to-date") {
      setAvailableUpdate(null);
      setUpdateBannerVisible(false);
      workspaceStore.pushToast(`vi3code v${result.currentVersion} is up to date`, "success");
    } else {
      workspaceStore.pushToast(`Update check failed: ${result.message}`, "warning");
    }
  }, []);

  const handleOpenReleaseUrl = useCallback((url: string) => {
    if (window.desktopBridge?.openExternal) {
      void window.desktopBridge.openExternal(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }, []);

  const handleDismissUpdate = useCallback((version: string) => {
    dismissUpdateVersion(version);
    setUpdateBannerVisible(false);
  }, []);

  const handleStatusLineUpdateClick = useCallback(() => {
    if (!availableUpdate) return;
    if (updateBannerVisible) {
      handleOpenReleaseUrl(availableUpdate.url);
    } else {
      setUpdateBannerVisible(true);
    }
  }, [availableUpdate, updateBannerVisible, handleOpenReleaseUrl]);
  useEffect(() => {
    workspaceStore.setSidebarGrouping(prefs.boringSidebarEnabled === true);
  }, [prefs.boringSidebarEnabled]);
  useEffect(() => {
    if (state.connection.status !== "connected") return;
    void prewarmPreviewConfig(state.serverConfig?.environmentId).catch(() => {});
  }, [state.connection.status, state.serverConfig?.environmentId]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setNowMs(Date.now());
    };
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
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
        nowMs,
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
      nowMs,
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

  // PAR-11: Unread badge sync
  useEffect(() => {
    const count = state.threads.reduce((acc, t) => acc + (isThreadAttention(t) ? 1 : 0), 0);
    updateUnreadBadge(count);
  }, [state.threads]);

  // PAR-11: Thread notification coordinator (never fires on initial snapshot sighting)
  useEffect(() => {
    const connKey = `${state.connection.status}:${
      state.connection.status === "connected" ? state.connection.label : ""
    }:${state.serverConfig?.environmentId ?? ""}`;
    if (state.connection.status !== "connected") {
      prevConnKeyRef.current = connKey;
      prevThreadStatusRef.current = new Map();
      return;
    }
    const isFreshConnection = prevConnKeyRef.current !== connKey;
    if (isFreshConnection) {
      prevConnKeyRef.current = connKey;
      const seeded = new Map<string, { status: string; pendingRuntimeRequest: boolean }>();
      for (const thread of state.threads) {
        seeded.set(thread.id, {
          status: thread.status,
          pendingRuntimeRequest: Boolean(thread.pendingRuntimeRequest),
        });
      }
      prevThreadStatusRef.current = seeded;
      return;
    }
    const prevMap = prevThreadStatusRef.current;
    const nextMap = new Map<string, { status: string; pendingRuntimeRequest: boolean }>();
    const envId = state.serverConfig?.environmentId ?? "default";
    const soundEnabled =
      !notifSettings.muted &&
      (notifSettings.mode === "sound" || notifSettings.mode === "notifications-and-sound");
    const desktopEnabled =
      !notifSettings.muted &&
      (notifSettings.mode === "notifications" || notifSettings.mode === "notifications-and-sound");
    const currentFocusedId = workspaceStore.getFocusedThreadId();
    const docFocused =
      typeof document !== "undefined" && !document.hidden && document.hasFocus();

    for (const thread of state.threads) {
      const pendingNow = Boolean(thread.pendingRuntimeRequest);
      nextMap.set(thread.id, {
        status: thread.status,
        pendingRuntimeRequest: pendingNow,
      });
      const prev = prevMap.get(thread.id);
      if (!prev) continue;
      const kind = shouldNotifyTransition(prev.status, thread.status, {
        archived: Boolean(thread.archivedAt),
        snoozed: isThreadSnoozed(thread, nowMs),
        muted: notifSettings.muted,
        mode: notifSettings.mode,
        onlyWhenNeeded: notifSettings.onlyWhenNeeded,
        isFocusedActiveThread: docFocused && currentFocusedId === thread.id,
        pendingRuntimeRequest: pendingNow,
        prevPendingRuntimeRequest: prev.pendingRuntimeRequest,
      });
      if (!kind) continue;
      if (soundEnabled) {
        playNotificationChime(kind);
      }
      if (desktopEnabled && typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          const n = new Notification(
            kind === "input" ? `Action needed: ${thread.title}` : `Completed: ${thread.title}`,
            {
              body:
                kind === "input"
                  ? thread.pendingRuntimeRequest?.kind
                    ? `Waiting for ${thread.pendingRuntimeRequest.kind.replace(/_/g, " ")}.`
                    : "Waiting for your input or approval."
                  : thread.status === "failed"
                    ? thread.lastError || "Run failed."
                    : "Thread finished.",
              tag: nextNotificationTag(envId, thread.id),
              silent: true,
            },
          );
          n.onclick = () => {
            window.focus();
            workspaceStore.openThread(thread.id, { focus: true });
            n.close();
          };
        } catch {
          // Ignore environments where constructing Notification throws.
        }
      }
    }
    prevThreadStatusRef.current = nextMap;
  }, [state.connection, state.serverConfig?.environmentId, state.threads, notifSettings, nowMs]);

  // PAR-13: Record Vim jump-list entries on thread or inspector file/tab changes
  useEffect(() => {
    if (!focusedThreadId) return;
    const key = `${focusedThreadId}|${state.inspectorOpen ? state.inspectorTab : ""}|${
      state.inspectorOpen ? state.inspectorFileToOpen ?? "" : ""
    }`;
    if (key === lastJumpKeyRef.current) return;
    lastJumpKeyRef.current = key;
    if (replayingJumpRef.current) {
      replayingJumpRef.current = false;
      return;
    }
    workspaceStore.recordJump({
      threadId: focusedThreadId,
      pane: state.activePane === "inspector" ? "inspector" : state.lastThreadPane,
      ...(state.inspectorOpen ? { inspectorTab: state.inspectorTab } : {}),
      ...(state.inspectorOpen && state.inspectorFileToOpen ? { filePath: state.inspectorFileToOpen } : {}),
    });
  }, [
    focusedThreadId,
    state.activePane,
    state.lastThreadPane,
    state.inspectorOpen,
    state.inspectorTab,
    state.inspectorFileToOpen,
  ]);

  // PAR-14: Track closed split panes and closed inspector tabs for Ctrl+Shift+T / :reopen
  const prevClosedSnapshotRef = useRef({
    primaryThreadId: state.primaryThreadId,
    secondaryThreadId: state.secondaryThreadId,
    inspectorOpen: state.inspectorOpen,
    inspectorTab: state.inspectorTab,
    inspectorFileToOpen: state.inspectorFileToOpen,
    focusedThreadId,
    zenMode: state.zenMode,
    maximized: state.maximized,
  });
  useEffect(() => {
    const prev = prevClosedSnapshotRef.current;
    prevClosedSnapshotRef.current = {
      primaryThreadId: state.primaryThreadId,
      secondaryThreadId: state.secondaryThreadId,
      inspectorOpen: state.inspectorOpen,
      inspectorTab: state.inspectorTab,
      inspectorFileToOpen: state.inspectorFileToOpen,
      focusedThreadId,
      zenMode: state.zenMode,
      maximized: state.maximized,
    };
    const layoutHidden = prev.zenMode || state.zenMode || prev.maximized || state.maximized;
    if (layoutHidden) return;
    if (prev.secondaryThreadId && !state.secondaryThreadId) {
      const closedThreadId =
        prev.secondaryThreadId !== state.primaryThreadId
          ? prev.secondaryThreadId
          : prev.primaryThreadId && prev.primaryThreadId !== state.primaryThreadId
            ? prev.primaryThreadId
            : null;
      if (closedThreadId) {
        rememberClosedView({ kind: "split-thread", threadId: closedThreadId });
      }
    }
    if (prev.inspectorOpen && !state.inspectorOpen) {
      rememberClosedView({
        kind: "inspector-tab",
        tab: prev.inspectorTab,
        ...(prev.focusedThreadId ? { threadId: prev.focusedThreadId } : {}),
        ...(prev.inspectorFileToOpen ? { filePath: prev.inspectorFileToOpen } : {}),
      });
    }
  }, [
    state.primaryThreadId,
    state.secondaryThreadId,
    state.inspectorOpen,
    state.inspectorTab,
    state.inspectorFileToOpen,
    focusedThreadId,
    state.zenMode,
    state.maximized,
  ]);

  // PAR-39: Server protocol version-skew banner evaluation
  const versionSkew = useMemo(
    () => (state.connection.status === "connected" ? evaluateVersionSkew(state.serverConfig) : null),
    [state.connection.status, state.serverConfig],
  );
  const skewUpdateInfo = useMemo(
    () => formatServerUpdateInstructions(state.serverConfig?.serverInstallation),
    [state.serverConfig?.serverInstallation],
  );
  const showVersionSkew = Boolean(
    versionSkew &&
      dismissedSkewKey !== versionSkew.dismissalKey &&
      !isVersionSkewDismissed(versionSkew.dismissalKey),
  );
  const handleSkewReconnect = useCallback(() => {
    const conn = workspaceStore.getState().connection;
    if (conn.status === "connected" && conn.mode === "remote" && conn.httpBaseUrl) {
      const { token } = loadSavedRemoteConfig();
      void workspaceStore.connectRemote(conn.httpBaseUrl, token).catch((err) => {
        workspaceStore.pushToast(
          `Reconnect failed: ${err instanceof Error ? err.message : String(err)}`,
          "error",
        );
      });
    } else if (conn.status === "connected" && conn.mode === "demo") {
      void workspaceStore.connectDemo();
    } else {
      void workspaceStore.boot();
    }
  }, []);
  const handleDismissVersionSkew = useCallback(() => {
    if (!versionSkew) return;
    dismissVersionSkew(versionSkew.dismissalKey);
    setDismissedSkewKey(versionSkew.dismissalKey);
  }, [versionSkew]);

  const modalTargetThread =
    (state.modalTargetThreadId ? workspaceStore.getThreadById(state.modalTargetThreadId) : null) ??
    focusedThread;
  const usageKey = "vi3code:usage:" + (state.serverConfig?.environmentId ??
    (state.connection.status === "connected" ? state.connection.httpBaseUrl ?? state.connection.label : "offline"));
  const focusedCwd = workspaceStore.getThreadCwd(focusedThreadId);

  // A cached projection can outlive a shell snapshot. Only confirm a still-listed target.
  const deleteTargetThread = useMemo(() => {
    if (!state.deleteTargetThreadId) return null;
    const threadsById = new Map([...state.archivedThreads, ...state.threads].map(thread => [thread.id, thread]));
    return threadsById.get(state.deleteTargetThreadId) ?? null;
  }, [state.deleteTargetThreadId, state.archivedThreads, state.threads]);
  const deleteTargetProject = deleteTargetThread
    ? state.projects.find(project => project.id === deleteTargetThread.projectId) ?? null : null;

  const renameThread = renameThreadId === null ? focusedThread : workspaceStore.getThreadById(renameThreadId);

  const sidebarCursor = Math.min(state.sidebarCursor, Math.max(0, sidebarRows.length - 1));
  const sidebarScope = JSON.stringify([state.sidebarViewMode, state.sidebarFilter, state.sidebarSearch]);
  const lastSidebar = useRef({ rows: sidebarRows, scope: sidebarScope, cursor: sidebarCursor });
  React.useLayoutEffect(() => {
    const last = lastSidebar.current;
    lastSidebar.current = { rows: sidebarRows, scope: sidebarScope, cursor: sidebarCursor };
    if (activePane !== "sidebar" || workspaceStore.getState() !== state) return;
    let index = sidebarCursor;
    if (state.vimMode === "SEARCH" && sidebarRows[index]?.kind !== "thread") {
      index = Math.max(0, sidebarRows.findIndex(row => row.kind === "thread"));
    } else if (last.scope === sidebarScope && last.rows !== sidebarRows && last.cursor === state.sidebarCursor) {
      const row = last.rows[last.cursor];
      if (row) {
        const key = sidebarKey(row);
        const moved = sidebarRows.findIndex(r => sidebarKey(r) === key);
        if (moved >= 0) index = moved;
      }
    }
    if (index !== state.sidebarCursor) workspaceStore.setSidebarCursor(index);
  }, [activePane, sidebarCursor, sidebarRows, sidebarScope, state]);

  const targetThreadFromContext = useCallback(() => {
    const row = state.activePane === "sidebar" ? sidebarRows[sidebarCursor] : null;
    if (state.activePane !== "sidebar") return focusedThread;
    return row?.kind === "thread" ? row.thread : null;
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

  const settleAndAdvance = useCallback(async (threadId: string) => {
    const current = workspaceStore.getState();
    const target = workspaceStore.getThreadById(threadId);
    if (!target || target.settledAt) return;
    const threadRows = vimCtxRef.current.sidebarRows.flatMap((r) =>
      r.kind === "thread" ? [r.thread] : [],
    );
    const now = Date.now();
    const eligible = (t: ThreadShell) => !t.settledAt && !t.archivedAt && !isThreadSnoozed(t, now);
    const nextCandidate =
      planForwardNavigation(threadRows, threadId, eligible) ??
      planForwardNavigation(current.threads, threadId, eligible);
    const guarded = await withSettlingGuard(threadId, async () => {
      await workspaceStore.updateThread(threadId, { type: "settle", settled: true });
    });
    if (guarded.skipped) return;
    if (workspaceStore.getFocusedThreadId() === threadId) {
      if (nextCandidate) {
        workspaceStore.openThread(nextCandidate.id, { focus: true });
        workspaceStore.pushToast("Thread settled · moved to next", "success");
      } else {
        workspaceStore.pushToast("Inbox zero!", "success");
        workspaceStore.setActiveModal("new-thread");
      }
    } else {
      workspaceStore.pushToast("Thread settled", "success");
    }
  }, []);
  const settleAndAdvanceRef = useRef(settleAndAdvance);
  settleAndAdvanceRef.current = settleAndAdvance;
  useEffect(() => {
    registerSettleAndAdvanceHandler(settleAndAdvance);
    return () => registerSettleAndAdvanceHandler(null);
  }, [settleAndAdvance]);

  const reopenClosedView = useCallback(() => {
    const current = workspaceStore.getState();
    const isAlreadyOpen = (view: ClosedView): boolean => {
      if (view.kind === "split-thread") {
        return view.threadId === current.primaryThreadId || view.threadId === current.secondaryThreadId;
      }
      if (!current.inspectorOpen) return false;
      if (view.filePath) {
        return current.inspectorTab === "files" && current.inspectorFileToOpen === view.filePath;
      }
      return current.inspectorTab === view.tab;
    };
    const plan = planNextReopen(isAlreadyOpen);
    for (const id of plan.droppedIds) removeClosedView(id);
    if (!plan.record) {
      workspaceStore.pushToast("No closed views to reopen", "info");
      return;
    }
    const { id, view } = plan.record;
    if (view.kind === "split-thread") {
      const exists =
        current.threads.some((t) => t.id === view.threadId) ||
        current.archivedThreads.some((t) => t.id === view.threadId);
      if (!exists) {
        deferClosedView(id);
        workspaceStore.pushToast("Closed thread is no longer available", "warning");
        return;
      }
      removeClosedView(id);
      workspaceStore.openThread(view.threadId, { split: true, focus: true });
      workspaceStore.pushToast("Reopened closed split", "info");
      return;
    }
    removeClosedView(id);
    if (view.threadId && view.threadId !== current.primaryThreadId && view.threadId !== current.secondaryThreadId) {
      const exists =
        current.threads.some((t) => t.id === view.threadId) ||
        current.archivedThreads.some((t) => t.id === view.threadId);
      if (exists) workspaceStore.openThread(view.threadId, { focus: false });
    }
    if (view.filePath) {
      workspaceStore.openFileInInspector(view.filePath);
    } else if (view.url) {
      workspaceStore.openBrowserUrl(view.url);
    } else {
      workspaceStore.setInspectorTab(view.tab);
      workspaceStore.setActivePane("inspector");
    }
    workspaceStore.pushToast(`Reopened inspector (${view.tab})`, "info");
  }, []);
  const reopenClosedViewRef = useRef(reopenClosedView);
  reopenClosedViewRef.current = reopenClosedView;

  useEffect(() => {
    if (state.activeModal !== "rename") setRenameThreadId(null);
    else if (renameThreadId === null) setRenameThreadId(targetThreadFromContext()?.id ?? null);
    else if (!renameThread) workspaceStore.setActiveModal(null);
  }, [state.activeModal, renameThreadId, renameThread, targetThreadFromContext]);

  useEffect(() => {
    if (
      (state.activeModal === "delete-thread" && !deleteTargetThread) ||
      ((state.activeModal === "thread-tags" || state.activeModal === "move-workspace") && !modalTargetThread) ||
      (state.activeModal === "rename" && !renameThread && (renameThreadId !== null || !targetThreadFromContext())) ||
      (state.activeModal === "thread-group" && !state.groupModalRequest)
    ) {
      workspaceStore.setActiveModal(null);
    }
  }, [state.activeModal, deleteTargetThread, modalTargetThread, renameThread, renameThreadId, targetThreadFromContext, state.groupModalRequest]);

  const executeExCommand = useCallback(
    (raw: string) => {
      const parsed = parseExCommand(raw);
      if (parsed.kind === "thread" && parsed.action === "rename") return renameFromContext(parsed.arg);
      if (/^:?rename$/i.test(raw.trim())) return renameFromContext();
      const trimmedRaw = raw.trim().replace(/^:\s*/, "");
      if (/^(tag|untag)$/i.test(trimmedRaw)) {
        const target = targetThreadFromContext();
        if (target) workspaceStore.setActiveModal("thread-tags", target.id);
        else workspaceStore.pushToast("No thread selected", "warning");
        return;
      }
      if (/^mode$/i.test(trimmedRaw)) {
        const target = targetThreadFromContext();
        if (target) {
          const nextMode = target.interactionMode === "plan" ? "default" : "plan";
          void workspaceStore.updateThread(target.id, { type: "interactionMode", mode: nextMode });
          workspaceStore.pushToast(`Interaction mode → ${nextMode}`, "info");
        } else {
          workspaceStore.pushToast("Interaction mode options: plan | default", "info");
        }
        return;
      }
      const activeTid = parsed.kind === "thread" ? targetThreadFromContext()?.id ?? null : workspaceStore.getFocusedThreadId();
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
          } else if (parsed.action === "tag" || parsed.action === "untag") {
            if (parsed.arg) {
              void workspaceStore.setThreadTag(activeTid, parsed.arg, parsed.action === "tag");
            } else {
              workspaceStore.setActiveModal("thread-tags", activeTid);
            }
          } else if (parsed.action === "move-workspace") {
            workspaceStore.setActiveModal("move-workspace", activeTid);
          } else if (parsed.action === "fork") {
            void workspaceStore.forkThread(activeTid);
          } else if (parsed.action === "delete") {
            workspaceStore.requestDeleteThread(activeTid);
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
            const nextMode =
              parsed.mode === "plan" || parsed.mode === "default"
                ? parsed.mode
                : workspaceStore.getThreadById(activeTid)?.interactionMode === "plan"
                  ? "default"
                  : "plan";
            void workspaceStore.updateThread(activeTid, {
              type: "interactionMode",
              mode: nextMode,
            });
            workspaceStore.pushToast(`Interaction mode → ${nextMode}`, "info");
          } else {
            workspaceStore.pushToast("Interaction mode options: plan | default", "info");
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
        case "sidebar-rows":
          workspaceStore.setActiveModal("sidebar-rows");
          break;
        case "usage-report":
          workspaceStore.setActiveModal("usage-report");
          break;
        case "usage":
          workspaceStore.setActiveModal("usage");
          break;
        case "voice": {
          const s = workspaceStore.getState();
          const voicePane =
            s.activePane === "primary" || s.activePane === "secondary"
              ? s.activePane
              : activeTid && activeTid === s.secondaryThreadId
                ? "secondary"
                : "primary";
          workspaceStore.toggleVoice(activeTid ?? undefined, voicePane);
          break;
        }
        case "mute": {
          const next = toggleNotificationsMuted();
          workspaceStore.pushToast(
            next.muted ? "Notifications muted" : "Notifications unmuted",
            "info",
          );
          break;
        }
        case "stash":
          window.dispatchEvent(new CustomEvent("vi3code:composer-stash", { detail: { action: "stash" } }));
          break;
        case "pop":
          window.dispatchEvent(new CustomEvent("vi3code:composer-stash", { detail: { action: "pop" } }));
          break;
        case "reopen":
          reopenClosedViewRef.current();
          break;
        case "update":
          void handleManualUpdateCheck();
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
    [state.projects, state.inspectorOpen, state.theme, renameFromContext, targetThreadFromContext, handleManualUpdateCheck],
  );

  // Scope motion to the original view, independently of renders from streaming text.
  React.useLayoutEffect(
    () => scroll.reset,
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

  const executeExCommandRef = useRef(executeExCommand);
  executeExCommandRef.current = executeExCommand;
  const vimCtxRef = useRef({
    indexedThreads,
    sidebarRows,
    sidebarCursor,
    targetThreadFromContext,
    renameFromContext,
  });
  vimCtxRef.current = {
    indexedThreads,
    sidebarRows,
    sidebarCursor,
    targetThreadFromContext,
    renameFromContext,
  };

  const dispatchVimAction = useCallback(
    (action: VimAction) => {
      const current = workspaceStore.getState();
      const ctx = vimCtxRef.current;
      const pane = current.activePane;
      if (action.type === "cursor.scroll") {
        const el = document.querySelector<HTMLElement>(`[data-scroll-pane="${pane}"]`);
        if (el) scroll.start(el, action.delta);
        return;
      }
      const activeTid = workspaceStore.getFocusedThreadId();
      const activeThread = workspaceStore.getThreadById(activeTid);
      const paneKey =
        pane === "primary" || pane === "secondary"
          ? pane
          : activeTid && activeTid === current.secondaryThreadId ? "secondary" : "primary";
      const find = paneKey === "primary" ? primaryFind : secondaryFind;
      const navigation = (paneKey === "primary" ? primaryNavigation : secondaryNavigation).current;
      const activeRows = navigation?.rows ?? [];
      const activeQueued = navigation?.execution.queuedMessages ?? [];
      const totalActiveRows = activeRows.length + activeQueued.length;
      const selected = Math.min(Math.max(0, totalActiveRows - 1), current.itemCursorByPane[paneKey]);
      const scroller = () => document.querySelector<HTMLElement>(`[data-scroll-pane="${pane}"]`);

      if (pane === "inspector" && inspectorNavigation.current?.handle(action)) return;

      switch (action.type) {
        case "focus.pane":
        case "focus.direction":
          if (action.direction === "left" || action.direction === "right" || pane === "inspector") {
            workspaceStore.focusDirection(action.direction);
          } else if (pane === "sidebar") {
            dispatchVimAction({ type: "cursor.jumpSection", kind: "heading", direction: action.direction === "down" ? 1 : -1 });
          } else if (action.direction === "down") {
            workspaceStore.focusPane(pane, "composer");
          } else if (current.activeRegion === "transcript") {
            workspaceStore.focusDirection("up");
          } else {
            workspaceStore.focusPane(pane, "transcript");
          }
          break;
        case "focus.cycle":
          workspaceStore.cyclePane(action.direction);
          break;
        case "focus.previous":
          workspaceStore.focusPreviousPane();
          break;
        case "focus.paneById":
          workspaceStore.focusPane(action.pane);
          break;
        case "workspace.swapSplits":
          workspaceStore.swapSplits();
          break;
        case "workspace.equalizeSplits":
          workspaceStore.equalizeSplits();
          break;
        case "workspace.maximize":
          workspaceStore.toggleMaximized();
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
          const target = ctx.indexedThreads[action.index - 1];
          if (target) workspaceStore.openThread(target.id, { focus: true });
          break;
        }
        case "workspace.nextAttention": {
          const attentionThreads = current.threads.filter((t) => isThreadAttention(t));
          if (attentionThreads.length === 0) {
            workspaceStore.pushToast("Inbox clear — no threads need attention", "success");
            break;
          }
          const currIdx = attentionThreads.findIndex((t) => t.id === activeTid);
          const nextIdx =
            currIdx < 0
              ? (action.direction === 1 ? 0 : attentionThreads.length - 1)
              : (currIdx + action.direction + attentionThreads.length) % attentionThreads.length;
          workspaceStore.openThread(attentionThreads[nextIdx]!.id, { focus: true });
          break;
        }
        case "cursor.line": {
          if (pane === "sidebar") workspaceStore.setSidebarCursor(Math.min(action.index, Math.max(0, ctx.sidebarRows.length - 1)));
          else if (pane !== "inspector" && totalActiveRows) workspaceStore.setItemCursor(paneKey, Math.min(action.index, totalActiveRows - 1));
          break;
        }
        case "cursor.viewport": {
          const el = scroller();
          if (el && totalActiveRows) {
            const index = viewportRow(el, totalActiveRows, action.position);
            if (index >= 0) workspaceStore.setItemCursor(paneKey, index);
          }
          break;
        }
        case "cursor.align": {
          const el = scroller();
          if (el && pane !== "inspector") {
            rowElement(el, pane === "sidebar" ? ctx.sidebarCursor : selected)?.scrollIntoView({ block: action.position });
          }
          break;
        }
        case "cursor.move": {
          if (pane === "sidebar") {
            workspaceStore.setSidebarCursor(moveRow(scroller(), ctx.sidebarRows.length, ctx.sidebarCursor, action.delta));
          } else if (pane !== "inspector") {
            const curr = selected;
            const next = moveRow(scroller(), totalActiveRows, curr, action.delta);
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
          if (pane === "sidebar") workspaceStore.setSidebarCursor(Math.max(0, ctx.sidebarRows.length - 1));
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
            const el = scroller();
            const size = el && rowElement(el, ctx.sidebarCursor)?.offsetHeight;
            const steps = el && size ? Math.max(1, Math.round(el.clientHeight / (2 * size))) : 4;
            workspaceStore.setSidebarCursor(moveRow(el, ctx.sidebarRows.length, ctx.sidebarCursor, action.direction * steps));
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
          if (pane === "sidebar") {
            const headers = action.kind === "heading";
            const indices = ctx.sidebarRows.flatMap((row, i) => (row.kind !== "thread") === headers ? [i] : []);
            const index = nextMatch(indices, ctx.sidebarCursor, action.direction, action.count);
            if (index >= 0) workspaceStore.setSidebarCursor(index);
            else workspaceStore.pushToast(headers ? "No headings in this view" : "No threads in this view");
          } else if (pane === "primary" || pane === "secondary") {
            const index = transcriptJump(activeRows, activeQueued.length, selected, action);
            if (index >= 0) {
              workspaceStore.setItemCursor(paneKey, index);
              if (index === selected) {
                const el = scroller();
                if (el) rowElement(el, index)?.scrollIntoView({ block: "nearest" });
              }
            } else {
              workspaceStore.pushToast(action.kind === "queue" ? "No queued prompts" : "No matching items");
            }
          }
          break;
        }
        case "fold.toggle":
        case "fold.open":
        case "fold.close": {
          if (pane === "sidebar") {
            const row = ctx.sidebarRows[ctx.sidebarCursor];
            if (!row) break;
            const open = row.kind === "project" ? !current.collapsedProjects[row.project.id] || !!current.sidebarSearch.trim()
              : row.kind === "shelf" ? row.open : row.kind === "group" ? !row.collapsed : false;
            if (action.type === "fold.close" && !open) {
              const parent = parentIndex(ctx.sidebarRows, ctx.sidebarCursor);
              if (parent >= 0) workspaceStore.setSidebarCursor(parent);
              break;
            }
            if (action.type === "fold.open" && open) {
              const child = ctx.sidebarCursor + 1;
              if (parentIndex(ctx.sidebarRows, child) === ctx.sidebarCursor) workspaceStore.setSidebarCursor(child);
              break;
            }
            if (row.kind === "project") {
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
          } else if (pane === "inspector" && current.inspectorTab === "terminal" && action.type === "fold.toggle") {
            workspaceStore.focusPane("inspector", "terminal");
          } else if (pane === "primary" || pane === "secondary") {
            const clampedIdx = selected;
            if (clampedIdx >= activeRows.length) {
              const qm = activeQueued[clampedIdx - activeRows.length];
              if (qm && activeTid && (action.type === "fold.toggle" || action.type === "fold.open")) {
                workspaceStore.requestEditQueuedRun(activeTid, qm.runId, paneKey);
              }
              break;
            }
            const row = activeRows[clampedIdx];
            if (!row) break;
            if (row.kind === "workgroup") {
              const child = activeRows[clampedIdx + 1];
              if (action.type === "fold.open" && row.expanded && child?.kind === "item" && child.parentGroupId === row.id) {
                workspaceStore.setItemCursor(paneKey, clampedIdx + 1);
                break;
              }
              // Keep the cursor on the header when expanding the last group.
              workspaceStore.setItemCursor(paneKey, clampedIdx);
              workspaceStore.toggleItemExpanded(
                row.id,
                action.type === "fold.open" ? true : action.type === "fold.close" ? false : undefined,
              );
            } else if (action.type === "fold.close" && row.nested && !current.expandedItems[row.item.id] && row.parentGroupId) {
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
        case "fold.closeAll": {
          const expand = action.type === "fold.openAll";
          if (pane === "sidebar") {
            if (current.sidebarViewMode === "activity") setSnoozedShelfOpen(expand);
            workspaceStore.setSidebarExpanded(expand);
          } else if (activeTid && pane !== "inspector") {
            const row = activeRows[selected];
            if (!expand && row?.kind === "item" && row.parentGroupId && current.itemCursorByPane[paneKey] !== LATEST_ROW) {
              const parent = activeRows.filter(r => r.kind !== "item" || !r.nested).findIndex(r => r.id === row.parentGroupId);
              if (parent >= 0) workspaceStore.setItemCursor(paneKey, parent);
            }
            workspaceStore.setAllItemsExpanded(activeTid, expand);
          }
          break;
        }
        case "sidebar.openSelected": {
          const row = ctx.sidebarRows[ctx.sidebarCursor];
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
          const t = ctx.targetThreadFromContext();
          if (t) void workspaceStore.updateThread(t.id, { type: "pin", pinned: !t.pinnedAt });
          break;
        }
        case "thread.settleToggle": {
          const t = ctx.targetThreadFromContext();
          if (t) {
            void workspaceStore.updateThread(t.id, { type: "settle", settled: !t.settledAt });
            workspaceStore.pushToast(t.settledAt ? "Thread unsettled" : "Thread settled", "success");
          }
          break;
        }
        case "thread.settleAndAdvance": {
          const t = ctx.targetThreadFromContext();
          if (t) void settleAndAdvanceRef.current(t.id);
          break;
        }
        case "history.jump": {
          const entry = action.direction === -1 ? workspaceStore.jumpBack() : workspaceStore.jumpForward();
          if (!entry) break;
          replayingJumpRef.current = true;
          workspaceStore.openThread(entry.threadId, { focus: true });
          if (entry.filePath) {
            workspaceStore.openFileInInspector(entry.filePath);
          } else if (entry.inspectorTab) {
            workspaceStore.setInspectorTab(entry.inspectorTab);
            if (entry.pane === "inspector") workspaceStore.setActivePane("inspector");
          }
          break;
        }
        case "view.reopenClosed":
          reopenClosedViewRef.current();
          break;
        case "composer.stash":
          window.dispatchEvent(new CustomEvent("vi3code:composer-stash", { detail: { action: "stash" } }));
          break;
        case "thread.snoozeToggle": {
          const t = ctx.targetThreadFromContext();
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
          const t = ctx.targetThreadFromContext();
          if (t) {
            void workspaceStore.updateThread(t.id, { type: "archive", archived: !t.archivedAt });
            workspaceStore.pushToast(t.archivedAt ? "Thread restored" : "Thread archived", "info");
          }
          break;
        }
        case "thread.fork": {
          const t = ctx.targetThreadFromContext();
          if (t) void workspaceStore.forkThread(t.id);
          break;
        }
        case "thread.moveProject":
        case "thread.delete": {
          const target = ctx.targetThreadFromContext();
          if (target) {
            if (action.type === "thread.delete") workspaceStore.requestDeleteThread(target.id);
            else workspaceStore.setActiveModal("move-workspace", target.id);
          }
          break;
        }
        case "thread.markUnread": {
          const t = ctx.targetThreadFromContext();
          if (t) {
            void workspaceStore.updateThread(t.id, { type: "markUnread" });
            workspaceStore.pushToast("Marked unread", "info");
          }
          break;
        }
        case "thread.rename":
          ctx.renameFromContext();
          break;
        case "thread.group": {
          const row = current.activePane === "sidebar" ? ctx.sidebarRows[ctx.sidebarCursor] : null;
          if (row?.kind === "group") {
            workspaceStore.openThreadGroupModal({ mode: "edit", group: row.group });
          } else {
            const t = ctx.targetThreadFromContext();
            if (t) workspaceStore.openThreadGroupModal({ mode: "assign", threadId: t.id });
          }
          break;
        }
        case "thread.ungroup": {
          const t = ctx.targetThreadFromContext();
          if (t?.group) void workspaceStore.setThreadGroup(t.id, null);
          break;
        }
        case "thread.stop":
          if (activeTid) void workspaceStore.stopThread(activeTid);
          break;
        case "thread.sendQueuedNow": {
          if ((pane === "primary" || pane === "secondary") && activeTid && activeQueued.length > 0) {
            const selectedQueued =
              selected >= activeRows.length ? activeQueued[selected - activeRows.length] : undefined;
            const target = selectedQueued ?? activeQueued[0];
            if (target) void workspaceStore.sendQueuedNow(activeTid, target.runId);
          }
          break;
        }
        case "thread.yank": {
          const clampedIdx = selected;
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
          if (!activeTid) break;
          const activeItems = current.projections[activeTid]?.items ?? [];
          const livePendingId = navigation?.execution.pendingApprovals.find(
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
            void workspaceStore.respondToRequest(activeTid, requestId, decision);
          }
          break;
        }
        case "thread.voiceToggle":
          workspaceStore.toggleVoice(activeTid ?? undefined, paneKey);
          break;
        case "mode.insert": {
          if (pane === "inspector") {
            if (current.inspectorTab === "terminal") {
              workspaceStore.focusPane("inspector", "terminal");
            } else if (current.inspectorTab === "browser") {
              workspaceStore.focusPane("inspector", "browser-address");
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
          if (pane === "sidebar" && current.sidebarSearch) workspaceStore.setSidebarSearch("");
          else if (pane === "primary" || pane === "secondary") find.current?.close();
          workspaceStore.setVimMode("NORMAL");
          break;
        case "mode.command":
          setCommandText(action.initial ?? "");
          workspaceStore.setVimMode("COMMAND");
          break;
        case "mode.search":
          searchOrigin.current = { pane, open: current.sidebarOpen, cursor: ctx.sidebarCursor, query: current.sidebarSearch };
          workspaceStore.setActivePane("sidebar");
          if (!current.sidebarOpen) workspaceStore.toggleSidebar();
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
            const target = ctx.targetThreadFromContext();
            if (target) workspaceStore.setActiveModal(action.modal, target.id);
          } else {
            workspaceStore.setActiveModal(action.modal);
          }
          break;
        case "thread.toggleInteractionMode":
          if (activeThread) {
            const next = activeThread.interactionMode === "plan" ? "default" : "plan";
            void workspaceStore.updateThread(activeThread.id, {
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
    [scroll],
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
      if (event.defaultPrevented || event.isComposing || event.getModifierState("AltGraph")) return;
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
        const key = event.key.toLowerCase();
        if (event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && (key === "h" || key === "k")) {
          event.preventDefault();
          event.stopPropagation();
          (document.activeElement as HTMLElement | null)?.blur?.();
          workspaceStore.setVimMode("NORMAL");
          workspaceStore.focusDirection(key === "h" ? "left" : "up");
          setKeyState(INITIAL_KEY_ENGINE_STATE);
          return;
        }
        return;
      }

      // Global Alt+v toggles voice dictation from BOTH Normal and Insert modes (outside terminal/webview)
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key?.toLowerCase() === "v") {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) {
          const s = workspaceStore.getState();
          const tid = workspaceStore.getFocusedThreadId();
          const voicePane =
            s.activePane === "primary" || s.activePane === "secondary"
              ? s.activePane
              : tid && tid === s.secondaryThreadId
                ? "secondary"
                : "primary";
          workspaceStore.toggleVoice(tid ?? undefined, voicePane);
        }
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

      if ((event.key === "Escape" || (event.ctrlKey && event.key === "[")) && (keyState.pendingKeys || keyState.countBuffer)) {
        event.preventDefault();
        setKeyState(INITIAL_KEY_ENGINE_STATE);
        return;
      }

      if (overlay && (sidebarOpen || inspectorOpen) && state.vimMode === "NORMAL" && event.key === "Escape" &&
          !state.activeRegion.endsWith("-preview")) {
        event.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
        closeOverlay();
        setKeyState(INITIAL_KEY_ENGINE_STATE);
        return;
      }

      // In Normal mode the editor is blurred. Only use the active chat's visible hint,
      // leaving Vim prefixes, focused controls and other panes to handle their own keys.
      if (
        (event.key === "Tab" || event.key === "Escape") &&
        (state.activePane === "primary" || state.activePane === "secondary") &&
        !keyState.pendingKeys && !keyState.countBuffer && !event.isComposing &&
        !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        (event.target === document.body || event.target === document.documentElement)
      ) {
        const input = state.activePane === "primary" ? primaryComposerRef : secondaryComposerRef;
        const selector = event.key === "Tab" ? "[data-accept-suggestion]" : "[data-dismiss-suggestion]";
        const button = input.current?.closest(".vi-composer")?.querySelector<HTMLButtonElement>(selector);
        if (button) {
          event.preventDefault();
          if (!event.repeat) button.click();
          return;
        }
      }

      // A selection takes precedence over the normal-mode Stop binding.
      if (event.ctrlKey && event.key === "c" && window.getSelection()?.toString()) {
        setKeyState(INITIAL_KEY_ENGINE_STATE);
        return;
      }

      // A held key must never archive multiple threads, answer a second
      // request, or turn an unfinished prefix into a destructive command.
      if (event.repeat && scroll.isPressed(event.key)) {
        event.preventDefault();
        return;
      }
      if (!["J", "K", "Shift"].includes(event.key)) scroll.cancel();
      if (event.repeat && !event.metaKey && !event.altKey &&
          (event.ctrlKey ? event.key === "c" : ["d", "x", "D", "A", "S", "Z", "s", "p", "F", "Enter", " "].includes(event.key))) {
        event.preventDefault();
        return;
      }
      const result = processNormalKey(
        keyState,
        {
          key: event.key,
          code: event.code,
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
  }, [scroll, keyState, state.vimMode, state.activePane, state.activeRegion, state.activeModal, dispatchVimAction, overlay, sidebarOpen, inspectorOpen, closeOverlay]);

  const handleCommandSubmit = useCallback((val: string) => {
    workspaceStore.setVimMode("NORMAL");
    setCommandText("");
    executeExCommandRef.current(val);
  }, []);
  const handleSearchChange = useCallback((val: string) => workspaceStore.setSidebarSearch(val), []);
  const handleSearchMove = useCallback((direction: 1 | -1) => {
    const { sidebarRows, sidebarCursor } = vimCtxRef.current;
    const matches = sidebarRows.flatMap((row, index) => row.kind === "thread" ? [index] : []);
    const index = nextMatch(matches, sidebarCursor, direction);
    if (index >= 0) workspaceStore.setSidebarCursor(index);
  }, []);
  const handleSearchSubmit = useCallback((split: boolean, keepFilter: boolean) => {
    if (workspaceStore.getState().vimMode !== "SEARCH") return;
    const { sidebarRows, sidebarCursor } = vimCtxRef.current;
    const row = sidebarRows[sidebarCursor];
    if (!keepFilter && row?.kind !== "thread") return;
    const origin = searchOrigin.current;
    searchOrigin.current = null;
    workspaceStore.setVimMode("NORMAL");
    if (!keepFilter && row?.kind === "thread") {
      workspaceStore.setSidebarSearch("");
      if (!origin?.open && workspaceStore.getState().sidebarOpen) workspaceStore.toggleSidebar();
      if (!split && origin?.pane === "secondary") workspaceStore.setActivePane("secondary");
      workspaceStore.openThread(row.thread.id, { split, focus: true });
    }
  }, []);
  const handleCancelInput = useCallback(() => {
    const origin = searchOrigin.current;
    if (workspaceStore.getState().vimMode === "SEARCH" && origin) {
      searchOrigin.current = null;
      workspaceStore.setSidebarSearch(origin.query);
      workspaceStore.setSidebarCursor(origin.cursor);
      if (!origin.open && workspaceStore.getState().sidebarOpen) workspaceStore.toggleSidebar();
      workspaceStore.setActivePane(origin.pane);
    }
    setCommandText("");
    workspaceStore.setVimMode("NORMAL");
  }, []);
  const handleOpenConnection = useCallback(() => workspaceStore.setActiveModal("connection"), []);
  const handleOpenHelp = useCallback(() => workspaceStore.setActiveModal("help"), []);
  const closeModal = useCallback(() => workspaceStore.setActiveModal(null), []);

  return (
    <div className="h-dvh w-dvw flex flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* PAR-39: Non-blocking server protocol version-skew banner */}
      {showVersionSkew && versionSkew && (
        <div
          role="alert"
          className="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1.5 border-b border-[var(--amber)]/50 bg-[var(--amber)]/10 text-xs text-[var(--text-primary)]"
        >
          <AlertTriangle size={14} className="shrink-0 text-[var(--amber)]" />
          <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>{versionSkew.summary}</span>
            {skewUpdateInfo.command ? (
              <code className="rounded bg-[var(--bg-app)]/70 px-1.5 py-0.5 font-mono text-[11px] text-[var(--amber)]">
                {skewUpdateInfo.command}
              </code>
            ) : (
              <span className="text-[var(--text-secondary)]">{skewUpdateInfo.instructions}</span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleSkewReconnect}
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11.5px] font-medium border border-[var(--amber)]/40 bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            >
              <RefreshCw size={11} />
              Reconnect
            </button>
            <button
              type="button"
              aria-label="Dismiss version mismatch warning"
              onClick={handleDismissVersionSkew}
              className="inline-flex items-center justify-center rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}
      {/* Paint the pane's inset shadow above opaque toolbars without intercepting clicks. */}
      <main
        ref={workspace}
        className="relative flex-1 min-h-0 flex overflow-hidden
          [&_[data-pane]:not(.absolute)]:relative [&_[data-pane]]:after:absolute
          [&_[data-pane]]:after:inset-0 [&_[data-pane]]:after:pointer-events-none
          [&_[data-pane]]:after:z-10 [&_[data-pane][data-active=true]]:after:[box-shadow:inherit]"
      >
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
            providers={state.serverConfig?.providers}
            runningTerminalsByThread={state.runningTerminalsByThread}
            rows={sidebarRows}
            threadGroupsEnabled={threadGroupsEnabled}
            groupTintEnabled={groupTintEnabled}
            olderSettled={state.olderSettled}
            loadingOlderSettled={state.loadingOlderSettled}
            onToggleSnoozedShelf={toggleSnoozedShelf}
          />
        )}

        <div
          className="flex-1 min-w-0 grid grid-rows-1 overflow-hidden"
          style={{ gridTemplateColumns: state.secondaryThreadId
            ? `minmax(0, ${state.splitRatio}fr) 6px minmax(0, ${1 - state.splitRatio}fr)`
            : "minmax(0, 1fr)" }}
          onFocus={event => trackComposerFocus(event, true)}
          onBlur={event => trackComposerFocus(event, false)}
        >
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
            navigationRef={primaryNavigation}
            findRef={primaryFind}
            composerInputRef={primaryComposerRef}
          />

          {state.secondaryThreadId && (
            <>
              <SplitDivider ratio={state.splitRatio} />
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
                navigationRef={secondaryNavigation}
                findRef={secondaryFind}
                composerInputRef={secondaryComposerRef}
              />
            </>
          )}
        </div>

        {inspectorEverOpened && (
          <Suspense fallback={null}>
            <LazyInspectorDrawer
              navigationRef={inspectorNavigation}
              hasPendingChord={Boolean(keyState.pendingKeys || keyState.countBuffer)}
              edgeHit={activePane === "inspector" ? edgeHint?.side : undefined}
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
          </Suspense>
        )}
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

      {/* Update notification banner */}
      {availableUpdate && updateBannerVisible && keyState.hints.length === 0 && (
        <UpdateNotification
          update={availableUpdate}
          onOpenRelease={handleOpenReleaseUrl}
          onDismiss={handleDismissUpdate}
        />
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
        edgeHint={edgeHint?.text}
        mode={state.vimMode}
        activePane={state.activePane}
        keyState={keyState}
        thread={focusedThread}
        connection={state.connection}
        sidebarOpen={sidebarOpen}
        hasSecondary={Boolean(state.secondaryThreadId)}
        inspectorOpen={inspectorOpen}
        inspectorTab={state.inspectorTab}
        activeRegion={state.activeRegion}
        providers={state.serverConfig?.providers}
        commandText={commandText}
        searchText={state.sidebarSearch}
        onCommandChange={setCommandText}
        onCommandSubmit={handleCommandSubmit}
        onSearchChange={handleSearchChange}
        onSearchMove={handleSearchMove}
        onSearchSubmit={handleSearchSubmit}
        onCancelInput={handleCancelInput}
        onOpenConnection={handleOpenConnection}
        onOpenHelp={handleOpenHelp}
        availableUpdate={availableUpdate}
        onOpenUpdate={handleStatusLineUpdateClick}
      />

      {/* Overlays & Modals */}
      <ErrorBoundary
        inline
        fallbackTitle="Dialog crashed"
        onReset={closeModal}
      >
        <Suspense fallback={null}>
          {state.activeModal === "fuzzy" && (
            <LazyFuzzyFinder
              open
              threads={state.threads}
              projects={state.projects}
              threadGroupsEnabled={threadGroupsEnabled}
              onClose={closeModal}
              onSelectThread={(id, split) => workspaceStore.openThread(id, { split, focus: true })}
              onRunCommand={(cmd) => executeExCommand(cmd)}
            />
          )}

          {(state.activeModal === "new-thread" || state.activeModal === "new-worktree") && (
            <LazyNewThreadModal
              open
              defaultWorktree={state.activeModal === "new-worktree"}
              projects={state.projects}
              group={state.newThreadGroup}
              onClose={closeModal}
            />
          )}

          {state.activeModal === "thread-group" && (
            <LazyThreadGroupModal
              request={state.groupModalRequest}
              threads={state.threads}
              threadGroupsEnabled={threadGroupsEnabled}
              onClose={closeModal}
            />
          )}

          {state.activeModal === "models" && (
            <LazyModelPickerModal
              open
              serverConfig={state.serverConfig}
              thread={focusedThread}
              onClose={closeModal}
            />
          )}

          {state.activeModal === "usage-report" && (
            <LazyUsageReport
              key={usageKey}
              backend={state.connection.status === "connected" ? workspaceStore.getBackend() : null}
              providers={state.liveUsage ?? state.serverConfig?.usageProviders ?? []}
            />
          )}
          {state.activeModal === "details" && <LazyThreadDetailsMenu />}
          {state.activeModal === "sidebar-rows" && (
            <LazySidebarRowLayoutModal hostname={state.serverConfig?.hostname} />
          )}
          {(state.activeModal === "settings" || state.activeModal === "automations") && (
            <LazySettings key={state.activeModal} state={state} onCheckForUpdate={handleManualUpdateCheck} />
          )}
          {state.activeModal === "connection" && (
            <LazyConnectionModal
              open
              connection={state.connection}
              onClose={closeModal}
            />
          )}

          {state.activeModal === "rename" && (
            <LazyRenameThreadModal
              open
              thread={renameThread}
              onClose={closeModal}
            />
          )}

          {state.activeModal === "delete-thread" && deleteTargetThread && (
            <LazyConfirmDeleteThreadModal
              open
              thread={deleteTargetThread}
              project={deleteTargetProject}
              onClose={closeModal}
            />
          )}

          {state.activeModal === "add-project" && (
            <LazyAddProjectModal
              open
              onClose={closeModal}
            />
          )}

          {state.activeModal === "git-branch" && (
            <LazyGitBranchModal
              open
              cwd={focusedCwd}
              onClose={closeModal}
            />
          )}

          {state.activeModal === "thread-search" && (
            <LazyThreadSearchModal
              open
              onClose={closeModal}
            />
          )}

          {state.activeModal === "thread-tags" && (
            <LazyThreadTagsModal
              open
              thread={modalTargetThread}
              allThreads={state.threads}
              onClose={closeModal}
            />
          )}

          {state.activeModal === "move-workspace" && (
            <LazyMoveWorkspaceModal
              open
              thread={modalTargetThread}
              projects={state.projects}
              onClose={closeModal}
            />
          )}

          {state.activeModal === "help" && (
            <LazyHelpModal
              open
              onClose={closeModal}
            />
          )}
        </Suspense>
      </ErrorBoundary>
    </div>
  );
};
