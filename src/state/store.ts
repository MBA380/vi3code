import { useSyncExternalStore } from "react";
import { DemoBackend } from "../protocol/demoBackend";
import { T3LiveBackend, detectDesktopBootstrap } from "../protocol/t3Connection";
import type {
  BackendAdapter,
  ConnectionState,
  ModelSelection,
  ProjectShell,
  ServerConfigSnapshot,
  ShellEvent,
  ThreadProjection,
  ThreadShell,
  ThreadStreamEvent,
  TurnItem,
} from "../protocol/types";
import type { InspectorTab, PaneId, SidebarFilter, ThemeId, VimMode } from "../vim/types";

export interface ToastMessage {
  readonly id: string;
  readonly text: string;
  readonly tone: "info" | "success" | "warning" | "error";
}

export type ActiveModal =
  | null
  | "fuzzy"
  | "models"
  | "connection"
  | "help"
  | "new-thread"
  | "new-worktree"
  | "rename";

export interface WorkspaceState {
  readonly connection: ConnectionState;
  readonly serverConfig: ServerConfigSnapshot | null;
  readonly projects: ReadonlyArray<ProjectShell>;
  readonly threads: ReadonlyArray<ThreadShell>;
  readonly archivedThreads: ReadonlyArray<ThreadShell>;
  readonly projections: Readonly<Record<string, ThreadProjection>>;
  readonly primaryThreadId: string | null;
  readonly secondaryThreadId: string | null;
  readonly activePane: PaneId;
  readonly vimMode: VimMode;
  readonly sidebarOpen: boolean;
  readonly zenMode: boolean;
  readonly sidebarFilter: SidebarFilter;
  readonly sidebarSearch: string;
  readonly sidebarCursor: number;
  readonly collapsedProjects: Readonly<Record<string, boolean>>;
  readonly itemCursorByPane: Readonly<{ primary: number; secondary: number }>;
  readonly expandedItems: Readonly<Record<string, boolean>>;
  readonly inspectorOpen: boolean;
  readonly inspectorTab: InspectorTab;
  readonly inspectorCursor: number;
  readonly activeModal: ActiveModal;
  readonly theme: ThemeId;
  readonly toasts: ReadonlyArray<ToastMessage>;
}

const THEME_STORAGE_KEY = "vi3code:theme";
const LAST_REMOTE_STORAGE_KEY = "vi3code:last-remote";

function loadSavedTheme(): ThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "tokyo-night" || raw === "catppuccin" || raw === "gruvbox" || raw === "obsidian") {
      return raw;
    }
  } catch {}
  return "tokyo-night";
}

export function loadSavedRemoteConfig(): { httpBaseUrl: string; token: string } {
  try {
    const raw = localStorage.getItem(LAST_REMOTE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { httpBaseUrl?: string; token?: string };
      return {
        httpBaseUrl: parsed.httpBaseUrl ?? "http://127.0.0.1:3773",
        token: parsed.token ?? "",
      };
    }
  } catch {}
  return { httpBaseUrl: "http://127.0.0.1:3773", token: "" };
}

function saveRemoteConfig(httpBaseUrl: string, token: string): void {
  try {
    localStorage.setItem(LAST_REMOTE_STORAGE_KEY, JSON.stringify({ httpBaseUrl, token }));
  } catch {}
}

function parseHashRoute(): { primary: string | null; secondary: string | null } {
  const hash = window.location.hash.replace(/^#\/?/, "");
  if (hash.startsWith("split/")) {
    const parts = hash.slice("split/".length).split("/");
    return {
      primary: parts[0] ? decodeURIComponent(parts[0]) : null,
      secondary: parts[1] ? decodeURIComponent(parts[1]) : null,
    };
  }
  if (hash.startsWith("thread/")) {
    const id = decodeURIComponent(hash.slice("thread/".length));
    return { primary: id || null, secondary: null };
  }
  return { primary: null, secondary: null };
}

function writeHashRoute(primary: string | null, secondary: string | null): void {
  try {
    const next =
      primary && secondary
        ? `#/split/${encodeURIComponent(primary)}/${encodeURIComponent(secondary)}`
        : primary
          ? `#/thread/${encodeURIComponent(primary)}`
          : "#/";
    if (window.location.hash !== next) {
      window.history.replaceState(null, "", next);
    }
  } catch {}
}

export function isThreadAttention(thread: ThreadShell): boolean {
  if (thread.archivedAt || thread.settledAt) return false;
  if (thread.pendingRuntimeRequest) return true;
  if (thread.status === "waiting" || thread.status === "failed") return true;
  if (
    thread.status === "idle" &&
    thread.latestRunCompletedAt &&
    (!thread.lastVisitedAt || thread.latestRunCompletedAt > thread.lastVisitedAt)
  ) {
    return true;
  }
  return false;
}

export function isThreadRunning(thread: ThreadShell): boolean {
  return (
    thread.status === "running" ||
    thread.status === "starting" ||
    thread.status === "preparing" ||
    thread.status === "queued"
  );
}

function applyTextDelta(items: ReadonlyArray<TurnItem>, event: Extract<ThreadStreamEvent, { kind: "text-delta" }>): TurnItem[] {
  let matched = false;
  const updated = items.map((item) => {
    const isTarget =
      item.id === event.id ||
      ("messageId" in item && item.messageId === event.id) ||
      ("planId" in item && item.planId === event.id);
    if (!isTarget) return item;
    matched = true;
    if (item.type === "assistant_message" || item.type === "reasoning") {
      return {
        ...item,
        text: item.text + event.chunk,
        streaming: event.done ? false : true,
      };
    }
    if (item.type === "proposed_plan") {
      return {
        ...item,
        markdown: item.markdown + event.chunk,
        streaming: event.done ? false : true,
      };
    }
    return item;
  });

  if (!matched && event.target !== "plan") {
    const nextOrd = (items[items.length - 1]?.ordinal ?? 0) + 1;
    updated.push({
      id: event.id,
      type: "assistant_message",
      ordinal: nextOrd,
      status: event.done ? "completed" : "running",
      text: event.chunk,
      streaming: !event.done,
    });
  }
  return updated;
}

class WorkspaceStore {
  private state: WorkspaceState;
  private listeners = new Set<() => void>();
  private backend: BackendAdapter | null = null;
  private unsubShell: (() => void) | null = null;
  private threadSubs = new Map<string, () => void>();

  constructor() {
    const theme = loadSavedTheme();
    document.documentElement.setAttribute("data-theme", theme);
    const route = parseHashRoute();
    this.state = {
      connection: { status: "disconnected" },
      serverConfig: null,
      projects: [],
      threads: [],
      archivedThreads: [],
      projections: {},
      primaryThreadId: route.primary,
      secondaryThreadId: route.secondary,
      activePane: "primary",
      vimMode: "NORMAL",
      sidebarOpen: true,
      zenMode: false,
      sidebarFilter: "all",
      sidebarSearch: "",
      sidebarCursor: 0,
      collapsedProjects: {},
      itemCursorByPane: { primary: 0, secondary: 0 },
      expandedItems: {},
      inspectorOpen: false,
      inspectorTab: "diff",
      inspectorCursor: 0,
      activeModal: null,
      theme,
      toasts: [],
    };
  }

  getState = (): WorkspaceState => this.state;

  getBackend = (): BackendAdapter | null => this.backend;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setState(updater: Partial<WorkspaceState> | ((prev: WorkspaceState) => WorkspaceState)): void {
    const next = typeof updater === "function" ? updater(this.state) : { ...this.state, ...updater };
    if (next === this.state) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  pushToast(text: string, tone: ToastMessage["tone"] = "info"): void {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this.setState((prev) => ({
      ...prev,
      toasts: [...prev.toasts.slice(-3), { id, text, tone }],
    }));
    setTimeout(() => {
      this.setState((prev) => ({
        ...prev,
        toasts: prev.toasts.filter((t) => t.id !== id),
      }));
    }, 3200);
  }

  async boot(): Promise<void> {
    const desktopBootstrap = detectDesktopBootstrap();
    if (desktopBootstrap) {
      try {
        await this.connectDesktop(desktopBootstrap.httpBaseUrl, desktopBootstrap.wsBaseUrl, desktopBootstrap.bootstrapToken, desktopBootstrap.label ?? "T3 Code Desktop");
        return;
      } catch (err) {
        this.pushToast(
          `Desktop backend unreachable (${err instanceof Error ? err.message : String(err)}). Loaded sandbox.`,
          "warning",
        );
      }
    }
    await this.connectDemo();
  }

  async connectDesktop(httpBaseUrl: string, wsBaseUrl?: string, bootstrapToken?: string, label = "T3 Code Local"): Promise<void> {
    const live = new T3LiveBackend({
      mode: "desktop",
      label,
      httpBaseUrl,
      wsBaseUrl,
      bootstrapToken,
      onDisconnect: (reason) => {
        this.setState({ connection: { status: "error", message: reason, label } });
        this.pushToast(`Disconnected: ${reason}`, "error");
      },
    });
    await this.attachBackend(live);
  }

  async connectRemote(httpBaseUrl: string, token?: string): Promise<void> {
    saveRemoteConfig(httpBaseUrl, token ?? "");
    const label = new URL(httpBaseUrl).host;
    const live = new T3LiveBackend({
      mode: "remote",
      label,
      httpBaseUrl,
      bearerToken: token?.trim() || undefined,
      onDisconnect: (reason) => {
        this.setState({ connection: { status: "error", message: reason, label } });
        this.pushToast(`Disconnected from ${label}: ${reason}`, "error");
      },
    });
    await this.attachBackend(live);
    this.pushToast(`Connected to ${label}`, "success");
  }

  async connectDemo(): Promise<void> {
    const demo = new DemoBackend();
    await this.attachBackend(demo);
  }

  private async attachBackend(adapter: BackendAdapter): Promise<void> {
    this.teardownBackend();
    this.setState({
      connection: { status: "connecting", label: adapter.label },
      projects: [],
      threads: [],
      archivedThreads: [],
      projections: {},
    });

    try {
      await adapter.connect();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.setState({ connection: { status: "error", message, label: adapter.label } });
      throw err;
    }

    this.backend = adapter;
    this.setState({
      connection: {
        status: "connected",
        mode: adapter.mode,
        label: adapter.label,
        httpBaseUrl: adapter.httpBaseUrl,
      },
    });

    adapter
      .getServerConfig()
      .then((serverConfig) => this.setState({ serverConfig }))
      .catch(() => {});

    this.unsubShell = adapter.subscribeShell((event) => this.handleShellEvent(event));
  }

  private teardownBackend(): void {
    this.unsubShell?.();
    this.unsubShell = null;
    for (const unsub of this.threadSubs.values()) unsub();
    this.threadSubs.clear();
    this.backend?.disconnect();
    this.backend = null;
  }

  private handleShellEvent(event: ShellEvent): void {
    if (event.kind === "archive.snapshot") {
      this.setState((prev) => ({
        ...prev,
        archivedThreads: event.threads,
      }));
      return;
    }

    if (event.kind === "snapshot") {
      const { projects, threads, archivedThreads } = event.snapshot;
      this.setState((prev) => {
        const nextArchived = archivedThreads.length > 0 ? archivedThreads : prev.archivedThreads;
        const allIds = new Set([...threads.map((t) => t.id), ...nextArchived.map((t) => t.id)]);
        const primaryThreadId =
          prev.primaryThreadId && allIds.has(prev.primaryThreadId)
            ? prev.primaryThreadId
            : threads[0]?.id ?? nextArchived[0]?.id ?? null;
        const secondaryThreadId =
          prev.secondaryThreadId && allIds.has(prev.secondaryThreadId) && prev.secondaryThreadId !== primaryThreadId
            ? prev.secondaryThreadId
            : null;
        writeHashRoute(primaryThreadId, secondaryThreadId);
        return {
          ...prev,
          projects,
          threads,
          archivedThreads: nextArchived,
          primaryThreadId,
          secondaryThreadId,
        };
      });
      this.syncThreadSubscriptions();
      return;
    }

    if (event.kind === "project.updated") {
      this.setState((prev) => {
        const exists = prev.projects.some((p) => p.id === event.project.id);
        return {
          ...prev,
          projects: exists
            ? prev.projects.map((p) => (p.id === event.project.id ? event.project : p))
            : [...prev.projects, event.project],
        };
      });
      return;
    }

    if (event.kind === "project.removed") {
      this.setState((prev) => ({
        ...prev,
        projects: prev.projects.filter((p) => p.id !== event.projectId),
      }));
      return;
    }

    if (event.kind === "thread.updated") {
      this.setState((prev) => {
        const key = event.location === "archive" ? "archivedThreads" : "threads";
        const list = prev[key];
        const exists = list.some((t) => t.id === event.thread.id);
        const updatedList = exists
          ? list.map((t) => (t.id === event.thread.id ? event.thread : t))
          : [event.thread, ...list];
        return { ...prev, [key]: updatedList };
      });
      return;
    }

    if (event.kind === "thread.patched") {
      this.setState((prev) => {
        const patchList = (list: ReadonlyArray<ThreadShell>) =>
          list.map((t) => (t.id === event.threadId ? { ...t, ...event.patch } : t));
        return {
          ...prev,
          threads: patchList(prev.threads),
          archivedThreads: patchList(prev.archivedThreads),
        };
      });
      return;
    }

    if (event.kind === "thread.removed") {
      this.setState((prev) => ({
        ...prev,
        threads: event.location === "active" ? prev.threads.filter((t) => t.id !== event.threadId) : prev.threads,
        archivedThreads:
          event.location === "archive"
            ? prev.archivedThreads.filter((t) => t.id !== event.threadId)
            : prev.archivedThreads,
      }));
    }
  }

  private syncThreadSubscriptions(): void {
    const backend = this.backend;
    if (!backend) return;
    const wanted = new Set<string>();
    if (this.state.primaryThreadId) wanted.add(this.state.primaryThreadId);
    if (this.state.secondaryThreadId) wanted.add(this.state.secondaryThreadId);

    for (const [id, unsub] of this.threadSubs.entries()) {
      if (!wanted.has(id)) {
        unsub();
        this.threadSubs.delete(id);
      }
    }

    for (const id of wanted) {
      if (!this.threadSubs.has(id)) {
        const unsub = backend.subscribeThread(id, (ev) => this.handleThreadEvent(id, ev));
        this.threadSubs.set(id, unsub);
      }
    }
  }

  private handleThreadEvent(threadId: string, event: ThreadStreamEvent): void {
    this.setState((prev) => {
      const existing = prev.projections[threadId];
      if (event.kind === "snapshot") {
        const items = event.projection.items;
        const lastIdx = Math.max(0, items.length - 1);
        const cursorPatch =
          prev.primaryThreadId === threadId
            ? { ...prev.itemCursorByPane, primary: lastIdx }
            : prev.secondaryThreadId === threadId
              ? { ...prev.itemCursorByPane, secondary: lastIdx }
              : prev.itemCursorByPane;
        return {
          ...prev,
          projections: { ...prev.projections, [threadId]: event.projection },
          itemCursorByPane: cursorPatch,
        };
      }
      if (!existing) return prev;
      if (event.kind === "item.upserted") {
        const idx = existing.items.findIndex((i) => i.id === event.item.id);
        const nextItems =
          idx >= 0
            ? existing.items.map((i, pos) => (pos === idx ? event.item : i))
            : [...existing.items, event.item].sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0));
        return {
          ...prev,
          projections: {
            ...prev.projections,
            [threadId]: { ...existing, items: nextItems },
          },
        };
      }
      if (event.kind === "text-delta") {
        return {
          ...prev,
          projections: {
            ...prev.projections,
            [threadId]: { ...existing, items: applyTextDelta(existing.items, event) },
          },
        };
      }
      if (event.kind === "thread.updated") {
        return {
          ...prev,
          projections: {
            ...prev.projections,
            [threadId]: { ...existing, thread: { ...existing.thread, ...event.patch } },
          },
        };
      }
      return prev;
    });
  }

  // ---- Navigation & UI state mutations ----

  setVimMode(vimMode: VimMode): void {
    this.setState({ vimMode });
  }

  setActivePane(activePane: PaneId): void {
    this.setState({ activePane });
  }

  openThread(threadId: string, options?: { split?: boolean; focus?: boolean }): void {
    this.setState((prev) => {
      let primaryThreadId = prev.primaryThreadId;
      let secondaryThreadId = prev.secondaryThreadId;
      let activePane = prev.activePane;

      if (options?.split) {
        if (!primaryThreadId) {
          primaryThreadId = threadId;
          activePane = "primary";
        } else if (primaryThreadId === threadId) {
          activePane = "primary";
        } else {
          secondaryThreadId = threadId;
          activePane = "secondary";
        }
      } else if (prev.activePane === "secondary" && prev.secondaryThreadId) {
        secondaryThreadId = threadId;
        if (options?.focus !== false) activePane = "secondary";
      } else {
        primaryThreadId = threadId;
        if (options?.focus !== false) activePane = "primary";
      }

      writeHashRoute(primaryThreadId, secondaryThreadId);
      return { ...prev, primaryThreadId, secondaryThreadId, activePane };
    });
    this.syncThreadSubscriptions();
    void this.backend?.updateThread(threadId, { type: "visit" }).catch(() => {});
  }

  splitVertical(): void {
    const { threads, primaryThreadId, secondaryThreadId } = this.state;
    if (secondaryThreadId) {
      this.setState({ activePane: "secondary" });
      return;
    }
    const candidate = threads.find((t) => t.id !== primaryThreadId) ?? threads[0];
    if (!candidate) {
      this.pushToast("No second thread available to split", "warning");
      return;
    }
    this.setState((prev) => {
      writeHashRoute(prev.primaryThreadId, candidate.id);
      const narrow = typeof window !== "undefined" && window.innerWidth < 1040;
      return {
        ...prev,
        secondaryThreadId: candidate.id,
        sidebarOpen: narrow ? false : prev.sidebarOpen,
        activePane: "secondary",
      };
    });
    this.syncThreadSubscriptions();
  }

  closeSplit(): void {
    const { secondaryThreadId, activePane, inspectorOpen } = this.state;
    if (activePane === "inspector" && inspectorOpen) {
      this.setState({ inspectorOpen: false, activePane: secondaryThreadId ? "secondary" : "primary" });
      return;
    }
    if (secondaryThreadId) {
      this.setState((prev) => {
        const nextPrimary = activePane === "primary" ? prev.secondaryThreadId : prev.primaryThreadId;
        writeHashRoute(nextPrimary, null);
        return { ...prev, primaryThreadId: nextPrimary, secondaryThreadId: null, activePane: "primary" };
      });
      this.syncThreadSubscriptions();
    } else if (inspectorOpen) {
      this.setState({ inspectorOpen: false, activePane: "primary" });
    }
  }

  toggleZenMode(): void {
    this.setState((prev) => {
      const nextZen = !prev.zenMode;
      return {
        ...prev,
        zenMode: nextZen,
        sidebarOpen: nextZen ? false : true,
        inspectorOpen: nextZen ? false : prev.inspectorOpen,
        activePane: "primary",
      };
    });
  }

  toggleSidebar(): void {
    this.setState((prev) => ({
      ...prev,
      sidebarOpen: !prev.sidebarOpen,
      zenMode: false,
      activePane: prev.sidebarOpen && prev.activePane === "sidebar" ? "primary" : prev.activePane,
    }));
  }

  setSidebarFilter(sidebarFilter: SidebarFilter): void {
    this.setState({ sidebarFilter, sidebarCursor: 0 });
  }

  cycleSidebarFilter(): void {
    const order: SidebarFilter[] = ["all", "active", "running", "attention", "archived"];
    const next = order[(order.indexOf(this.state.sidebarFilter) + 1) % order.length]!;
    this.setState({ sidebarFilter: next, sidebarCursor: 0 });
    this.pushToast(`Filter: ${next}`, "info");
  }

  setSidebarSearch(sidebarSearch: string): void {
    this.setState({ sidebarSearch, sidebarCursor: 0 });
  }

  setSidebarCursor(cursor: number): void {
    this.setState({ sidebarCursor: Math.max(0, cursor) });
  }

  toggleProjectCollapsed(projectId: string, force?: boolean): void {
    this.setState((prev) => ({
      ...prev,
      collapsedProjects: {
        ...prev.collapsedProjects,
        [projectId]: force !== undefined ? force : !prev.collapsedProjects[projectId],
      },
    }));
  }

  setItemCursor(pane: "primary" | "secondary", index: number): void {
    this.setState((prev) => ({
      ...prev,
      itemCursorByPane: { ...prev.itemCursorByPane, [pane]: Math.max(0, index) },
    }));
  }

  toggleItemExpanded(itemId: string, force?: boolean): void {
    this.setState((prev) => ({
      ...prev,
      expandedItems: {
        ...prev.expandedItems,
        [itemId]: force !== undefined ? force : !prev.expandedItems[itemId],
      },
    }));
  }

  setAllItemsExpanded(threadId: string, expanded: boolean): void {
    const items = this.state.projections[threadId]?.items ?? [];
    this.setState((prev) => {
      const next = { ...prev.expandedItems };
      for (const item of items) next[item.id] = expanded;
      return { ...prev, expandedItems: next };
    });
  }

  toggleInspector(tab?: InspectorTab): void {
    this.setState((prev) => {
      const narrow = typeof window !== "undefined" && window.innerWidth < 1040;
      if (tab) {
        const closing = prev.inspectorOpen && prev.inspectorTab === tab;
        return {
          ...prev,
          inspectorOpen: !closing,
          inspectorTab: tab,
          sidebarOpen: !closing && narrow ? false : prev.sidebarOpen,
          zenMode: false,
          activePane: !closing ? "inspector" : "primary",
        };
      }
      const nextOpen = !prev.inspectorOpen;
      return {
        ...prev,
        inspectorOpen: nextOpen,
        sidebarOpen: nextOpen && narrow ? false : prev.sidebarOpen,
        activePane: nextOpen ? "inspector" : "primary",
      };
    });
  }

  setInspectorTab(inspectorTab: InspectorTab): void {
    this.setState({ inspectorTab, inspectorOpen: true, inspectorCursor: 0 });
  }

  nextInspectorTab(): void {
    const tabs: InspectorTab[] = ["diff", "files", "terminal"];
    const next = tabs[(tabs.indexOf(this.state.inspectorTab) + 1) % tabs.length]!;
    this.setState({ inspectorTab: next, inspectorCursor: 0 });
  }

  setInspectorCursor(inspectorCursor: number): void {
    this.setState({ inspectorCursor: Math.max(0, inspectorCursor) });
  }

  setActiveModal(activeModal: ActiveModal): void {
    this.setState({ activeModal });
  }

  setTheme(theme: ThemeId): void {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {}
    this.setState({ theme });
    this.pushToast(`Theme: ${theme}`, "info");
  }

  // ---- Active thread helpers & backend mutations ----

  getFocusedThreadId(): string | null {
    if (this.state.activePane === "secondary" && this.state.secondaryThreadId) {
      return this.state.secondaryThreadId;
    }
    return this.state.primaryThreadId;
  }

  getThreadById(threadId: string | null): ThreadShell | null {
    if (!threadId) return null;
    return (
      this.state.threads.find((t) => t.id === threadId) ??
      this.state.archivedThreads.find((t) => t.id === threadId) ??
      null
    );
  }

  getThreadCwd(threadId: string | null): string {
    const thread = this.getThreadById(threadId);
    if (!thread) return this.state.projects[0]?.workspaceRoot ?? ".";
    if (thread.worktreePath) return thread.worktreePath;
    const project = this.state.projects.find((p) => p.id === thread.projectId);
    return project?.workspaceRoot ?? ".";
  }

  async sendMessage(threadId: string, text: string, steer = false): Promise<void> {
    const backend = this.backend;
    if (!backend || !text.trim()) return;
    const thread = this.getThreadById(threadId);
    try {
      await backend.sendMessage(threadId, text.trim(), {
        modelSelection: thread?.modelSelection,
        activeRunId: thread?.activeRunId,
        steer,
      });
    } catch (err) {
      this.pushToast(`Failed to send: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async stopThread(threadId: string): Promise<void> {
    const backend = this.backend;
    if (!backend) return;
    const thread = this.getThreadById(threadId);
    try {
      await backend.stopThread(threadId, thread?.activeRunId);
      this.pushToast("Stop requested", "info");
    } catch (err) {
      this.pushToast(`Stop failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async respondToApproval(
    threadId: string,
    requestId: string,
    decision: "accept" | "acceptForSession" | "decline" | "cancel",
  ): Promise<void> {
    const backend = this.backend;
    if (!backend) return;
    try {
      await backend.respondToRequest(threadId, requestId, decision);
      this.pushToast(decision === "decline" ? "Declined request" : "Approved request", "success");
    } catch (err) {
      this.pushToast(`Response failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async launchThread(options: {
    projectId: string;
    title: string;
    initialPrompt?: string;
    worktree?: boolean;
    baseRef?: string;
    modelSelection?: ModelSelection;
    interactionMode?: "default" | "plan";
  }): Promise<void> {
    const backend = this.backend;
    if (!backend) return;
    try {
      const id = await backend.launchThread(options);
      this.openThread(id, { focus: true });
      this.pushToast(options.worktree ? "Launched worktree thread" : "Created thread", "success");
    } catch (err) {
      this.pushToast(`Launch failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async updateThread(
    threadId: string,
    action: Parameters<BackendAdapter["updateThread"]>[1],
  ): Promise<void> {
    const backend = this.backend;
    if (!backend) return;
    try {
      await backend.updateThread(threadId, action);
    } catch (err) {
      this.pushToast(`Update failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }
}

export const workspaceStore = new WorkspaceStore();

export function useWorkspaceState(): WorkspaceState {
  return useSyncExternalStore(workspaceStore.subscribe, workspaceStore.getState);
}
