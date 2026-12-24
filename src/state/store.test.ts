import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  BackendAdapter,
  ServerConfigSnapshot,
  ShellEvent,
  ThreadShell,
  ThreadStreamEvent,
} from "../protocol/types";
import { formatEffortLabel, formatModelSlug, getProjectMonogram, isScratchProject, resolveModelDisplay } from "../utils/display";
import { LATEST_ROW, WorkspaceStore, workspaceStore } from "./store";

function makeThread(id: string, overrides: Partial<ThreadShell> = {}): ThreadShell {
  return {
    id,
    projectId: "p1",
    title: id,
    status: "idle",
    branch: null,
    worktreePath: null,
    modelSelection: { instanceId: "codex", model: "gpt-5" },
    ...overrides,
  } as ThreadShell;
}

function makeBackend(overrides: Partial<BackendAdapter> = {}) {
  let shellHandler: ((ev: ShellEvent) => void) | null = null;
  let configHandler: ((cfg: ServerConfigSnapshot) => void) | null = null;
  const threadHandlers = new Map<string, (ev: ThreadStreamEvent) => void>();

  const backend: BackendAdapter = {
    mode: "remote",
    label: "test",
    httpBaseUrl: "http://127.0.0.1:3773",
    connect: vi.fn(async () => {}),
    disconnect: vi.fn(),
    getServerConfig: vi.fn(async () => ({ providers: [] })),
    subscribeServerConfig: vi.fn((cb) => {
      configHandler = cb;
      return () => {
        configHandler = null;
      };
    }),
    subscribeShell: vi.fn((cb) => {
      shellHandler = cb;
      return () => {
        shellHandler = null;
      };
    }),
    subscribeThread: vi.fn((id, cb) => {
      threadHandlers.set(id, cb);
      return () => {
        threadHandlers.delete(id);
      };
    }),
    getTurnItem: vi.fn(async () => null),
    subscribeCommandOutput: vi.fn(() => () => {}),
    createAssetUrl: vi.fn(async () => null),
    sendMessage: vi.fn(async () => {}),
    stopThread: vi.fn(async () => {}),
    respondToRequest: vi.fn(async () => {}),
    answerSecretRequest: vi.fn(async () => {}),
    launchThread: vi.fn(async () => "new-t"),
    forkThread: vi.fn(async () => null),
    deleteThread: vi.fn(async () => {}),
    rollbackCheckpoint: vi.fn(async () => "cmd"),
    searchThreads: vi.fn(async () => []),
    addProject: vi.fn(async () => {}),
    createNewProject: vi.fn(async () => {}),
    updateThread: vi.fn(async () => {}),
    getThreadFamily: vi.fn(async () => []),
    getDiffPreview: vi.fn(async () => ({ title: "", diff: "", files: [] })),
    getBranchCommits: vi.fn(async () => []),
    getVcsStatus: vi.fn(async () => ({ isRepo: true, branch: "main", hasWorkingTreeChanges: false, changedFilesCount: 0, ahead: 0, behind: 0 })),
    listBranches: vi.fn(async () => []),
    switchBranch: vi.fn(async () => {}),
    createBranch: vi.fn(async () => {}),
    gitPull: vi.fn(async () => {}),
    gitRunAction: vi.fn(async () => {}),
    listFiles: vi.fn(async () => []),
    searchContents: vi.fn(async () => []),
    readFile: vi.fn(async () => ""),
    openInEditor: vi.fn(async () => {}),
    listPreviewSessions: vi.fn(async () => []),
    openPreviewSession: vi.fn(async () => null),
    closePreviewSession: vi.fn(async () => {}),
    attachTerminal: vi.fn(() => () => {}),
    writeTerminal: vi.fn(async () => {}),
    resizeTerminal: vi.fn(async () => {}),
    clearTerminal: vi.fn(async () => {}),
    closeTerminal: vi.fn(async () => {}),
    ...overrides,
  };

  return {
    backend,
    emitShell: (ev: ShellEvent) => shellHandler?.(ev),
    emitConfig: (cfg: ServerConfigSnapshot) => configHandler?.(cfg),
    emitThread: (id: string, ev: ThreadStreamEvent) => threadHandlers.get(id)?.(ev),
  };
}

describe("workspaceStore invariants & bug fixes", () => {
  afterEach(() => {
    workspaceStore.disconnect();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("enforces pane invariants, zenMode restore, setInspectorTab, toggleInspector, fileToOpenNonce, and paneId", () => {
    workspaceStore.setInspectorTab("files");
    expect(workspaceStore.getState().zenMode).toBe(false);
    expect(workspaceStore.getState().inspectorOpen).toBe(true);

    // Non-inspector active pane is preserved when closing inspector.
    workspaceStore.setActivePane("primary");
    workspaceStore.toggleInspector();
    expect(workspaceStore.getState().inspectorOpen).toBe(false);
    expect(workspaceStore.getState().activePane).toBe("primary");

    // Closing inspector while focused on sidebar keeps sidebar focus.
    workspaceStore.setInspectorTab("diff");
    if (!workspaceStore.getState().sidebarOpen) workspaceStore.toggleSidebar();
    workspaceStore.setActivePane("sidebar");
    workspaceStore.toggleInspector("diff");
    expect(workspaceStore.getState().inspectorOpen).toBe(false);
    expect(workspaceStore.getState().activePane).toBe("sidebar");

    // Entering and exiting Zen mode restores pre-Zen layout & focus.
    workspaceStore.setInspectorTab("files");
    workspaceStore.setActivePane("inspector");
    workspaceStore.toggleZenMode();
    expect(workspaceStore.getState().zenMode).toBe(true);
    expect(workspaceStore.getState().sidebarOpen).toBe(false);
    expect(workspaceStore.getState().inspectorOpen).toBe(false);
    expect(workspaceStore.getState().activePane).toBe("primary");
    workspaceStore.toggleZenMode();
    expect(workspaceStore.getState().zenMode).toBe(false);
    expect(workspaceStore.getState().sidebarOpen).toBe(true);
    expect(workspaceStore.getState().inspectorOpen).toBe(true);
    expect(workspaceStore.getState().activePane).toBe("inspector");

    // Re-opening the same file increments fileToOpenNonce.
    const n0 = workspaceStore.getState().fileToOpenNonce;
    workspaceStore.openFileInInspector("src/a.ts");
    const n1 = workspaceStore.getState().fileToOpenNonce;
    workspaceStore.openFileInInspector("src/a.ts");
    expect(n1).toBe(n0 + 1);
    expect(workspaceStore.getState().fileToOpenNonce).toBe(n0 + 2);

    // Optional paneId is preserved on editQueuedRequest & voiceToggleRequest.
    workspaceStore.requestEditQueuedRun("t1", "q1", "secondary");
    expect(workspaceStore.getState().editQueuedRequest?.paneId).toBe("secondary");
    workspaceStore.toggleVoice("t1", "primary");
    expect(workspaceStore.getState().voiceToggleRequest?.paneId).toBe("primary");
  });

  it("preserves both pending primary and secondary archived route IDs until archive.snapshot arrives", async () => {
    vi.stubGlobal("window", {
      location: { hash: "#/split/arch-1/arch-2" },
      history: { replaceState: vi.fn() },
      innerWidth: 1400,
    });
    const mock = makeBackend();
    await (workspaceStore as unknown as { attachBackend: (b: BackendAdapter) => Promise<void> }).attachBackend(mock.backend);
    mock.emitShell({
      kind: "snapshot",
      snapshot: { sequence: 1, projects: [], threads: [makeThread("active-1")], archivedThreads: [], olderSettled: null },
    });
    expect(workspaceStore.getState().primaryThreadId).toBe("arch-1");
    expect(workspaceStore.getState().secondaryThreadId).toBe("arch-2");

    mock.emitShell({
      kind: "archive.snapshot",
      threads: [makeThread("arch-1"), makeThread("arch-2")],
    });
    expect(workspaceStore.getState().primaryThreadId).toBe("arch-1");
    expect(workspaceStore.getState().secondaryThreadId).toBe("arch-2");
  });

  it("computes lastError from latestNonQueued, patches shell pendingRuntimeRequest, deduplicates loadThreadFamily, forwards filesByQuestion, guards stale config, and clears script timers", async () => {
    vi.useFakeTimers();
    let resolveCfg: ((cfg: ServerConfigSnapshot) => void) | undefined;
    const mock = makeBackend({
      getServerConfig: vi.fn(
        () =>
          new Promise<ServerConfigSnapshot>((resolve) => {
            resolveCfg = resolve;
          }),
      ),
    });
    await (workspaceStore as unknown as { attachBackend: (b: BackendAdapter) => Promise<void> }).attachBackend(mock.backend);

    // Push a newer serverConfig before initial getServerConfig resolves.
    mock.emitConfig({ environmentId: "new-env", providers: [] });
    resolveCfg?.({ environmentId: "stale-env", providers: [] });
    await Promise.resolve();
    expect(workspaceStore.getState().serverConfig?.environmentId).toBe("new-env");

    mock.emitShell({
      kind: "snapshot",
      snapshot: { sequence: 1, projects: [], threads: [makeThread("t1")], archivedThreads: [], olderSettled: null },
    });
    mock.emitThread("t1", {
      kind: "snapshot",
      projection: {
        thread: makeThread("t1"),
        items: [],
        runs: [
          { id: "r1", ordinal: 1, status: "completed" },
          { id: "r2", ordinal: 2, status: "failed", failure: { message: "boom" } },
        ],
        runtimeRequests: [],
      },
    });

    // Stale completed older run r1 must NOT wipe r2's lastError.
    mock.emitThread("t1", {
      kind: "run.upserted",
      run: { id: "r1", ordinal: 1, status: "completed" },
    });
    expect(workspaceStore.getState().projections.t1?.thread.lastError).toBe("boom");
    expect(workspaceStore.getState().threads[0]?.lastError).toBe("boom");

    // runtime-request.upserted patches shell list as well as projection.
    mock.emitThread("t1", {
      kind: "runtime-request.upserted",
      request: { id: "req1", kind: "approval", status: "pending", createdAt: "2026-12-23T00:00:00Z" },
    });
    expect(workspaceStore.getState().threads[0]?.pendingRuntimeRequest?.id).toBe("req1");

    // respondToRequest forwards filesByQuestion.
    const files = { q1: [{ name: "a.png", mimeType: "image/png", dataUrl: "data:image/png;base64,YQ==" }] };
    await workspaceStore.respondToRequest("t1", "req1", "accept", undefined, { q1: "yes" }, files);
    expect(mock.backend.respondToRequest).toHaveBeenCalledWith("t1", "req1", "accept", undefined, { q1: "yes" }, files);

    // Concurrent openThread / syncThreadSubscriptions loadThreadFamily calls deduplicate.
    vi.mocked(mock.backend.getThreadFamily!).mockClear();
    workspaceStore.openThread("t2");
    expect(mock.backend.getThreadFamily).toHaveBeenCalledTimes(1);
    expect(mock.backend.getThreadFamily).toHaveBeenCalledWith("t2");

    // runProjectScript timers are cancelled on disconnect/teardown.
    workspaceStore.runProjectScript("t1", { id: "s1", name: "test", command: "echo hi", icon: "play", runOnWorktreeCreate: false });
    workspaceStore.disconnect();
    vi.advanceTimersByTime(1000);
    expect(mock.backend.writeTerminal).not.toHaveBeenCalled();
  });

  it("validates URL and does not persist remote config on failed connectRemote", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    });
    await expect(workspaceStore.connectRemote("not-a-url", "tok")).rejects.toThrow();
    expect(store.get("vi3code:last-remote")).toBeUndefined();
  });
});

describe("spatial workspace", () => {
  let store: WorkspaceStore;

  async function start(overrides: Partial<BackendAdapter> = {}, ids = ["a", "b", "c", "d"]) {
    vi.useFakeTimers();
    const replaceState = vi.fn();
    vi.stubGlobal("window", { location: { hash: "" }, history: { replaceState }, innerWidth: 1400 });
    store = new WorkspaceStore();
    const mock = makeBackend(overrides);
    await (store as unknown as { attachBackend: (b: BackendAdapter) => Promise<void> }).attachBackend(mock.backend);
    mock.emitShell({
      kind: "snapshot",
      snapshot: { sequence: 1, projects: [], threads: ids.map(id => makeThread(id)), archivedThreads: [] },
    });
    return { ...mock, replaceState };
  }

  afterEach(() => {
    store.disconnect();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function openSplit() {
    store.openThread("b", { split: true });
    store.setItemCursor("primary", 10);
    store.setItemCursor("secondary", 20);
  }

  it("uses the last thread pane from drawers and keeps already open threads unique", async () => {
    await start();
    openSplit();
    store.setActivePane("sidebar");
    store.openThread("c");
    expect(store.getState()).toMatchObject({
      primaryThreadId: "a", secondaryThreadId: "c", activePane: "secondary",
      itemCursorByPane: { primary: 10, secondary: LATEST_ROW },
    });
    store.focusPane("inspector");
    store.openThread("d");
    expect(store.getState()).toMatchObject({ primaryThreadId: "a", secondaryThreadId: "d" });
    store.openThread("a");
    expect(store.getState().activePane).toBe("primary");
    store.openThread("d", { split: true });
    expect(store.getState().activePane).toBe("secondary");
    store.openThread("d", { split: true });
    expect(store.getState()).toMatchObject({ primaryThreadId: "a", secondaryThreadId: "d", activePane: "secondary" });
    store.openThread("b", { split: true });
    expect(store.getState()).toMatchObject({ primaryThreadId: "b", secondaryThreadId: "d", activePane: "primary" });
    store.focusPane("sidebar");
    store.openThread("c", { focus: false });
    expect(store.getState()).toMatchObject({ primaryThreadId: "c", secondaryThreadId: "d", activePane: "sidebar" });
  });

  it("refuses to duplicate the sole thread when splitting", async () => {
    await start({}, ["a"]);
    store.openThread("a", { split: true });
    store.splitVertical();
    expect(store.getState()).toMatchObject({ primaryThreadId: "a", secondaryThreadId: null, activePane: "primary" });
  });

  it("closes each drawer independently and promotes the secondary cursor when closing primary", async () => {
    await start();
    openSplit();
    store.focusPane("inspector");
    store.focusPane("sidebar");
    store.closeSplit();
    expect(store.getState()).toMatchObject({
      sidebarOpen: false, inspectorOpen: true, activePane: "secondary", secondaryThreadId: "b",
    });
    store.focusPane("inspector");
    store.closePane("inspector");
    expect(store.getState()).toMatchObject({ inspectorOpen: false, activePane: "secondary", secondaryThreadId: "b" });
    store.closePane("primary");
    expect(store.getState()).toMatchObject({
      primaryThreadId: "b", secondaryThreadId: null, activePane: "primary",
      itemCursorByPane: { primary: 20, secondary: LATEST_ROW },
    });
    store.closePane("primary");
    expect(store.getState().toasts.at(-1)?.text).toBe("Only one thread pane");
    expect(store.getState().primaryThreadId).toBe("b");
  });

  it("closes secondary without touching the primary cursor", async () => {
    await start();
    openSplit();
    store.closePane("secondary");
    expect(store.getState()).toMatchObject({
      primaryThreadId: "a", secondaryThreadId: null, activePane: "primary", itemCursorByPane: { primary: 10 },
    });
  });

  it("swaps conversation, cursor and focus atomically, including when in the sidebar", async () => {
    const { replaceState } = await start();
    openSplit();
    const notify = vi.fn();
    const unsubscribe = store.subscribe(notify);
    store.swapSplits();
    expect(notify).toHaveBeenCalledTimes(1);
    unsubscribe();
    expect(store.getState()).toMatchObject({
      primaryThreadId: "b", secondaryThreadId: "a", activePane: "primary", previousPane: "secondary",
      itemCursorByPane: { primary: 20, secondary: 10 },
    });
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "#/split/b/a");
    store.setActivePane("sidebar");
    store.swapSplits();
    expect(store.getState()).toMatchObject({ activePane: "sidebar", lastThreadPane: "secondary" });
    expect(store.getFocusedThreadId()).toBe("b");
  });

  it("clamps and equalizes splits and restores the layout after maximizing from a drawer", async () => {
    const { replaceState } = await start();
    openSplit();
    store.setSplitRatio(-1);
    expect(store.getState().splitRatio).toBe(0.25);
    store.setSplitRatio(2);
    expect(store.getState().splitRatio).toBe(0.75);
    store.focusPane("inspector", "diff-preview");
    store.toggleMaximized();
    expect(store.getState()).toMatchObject({
      sidebarOpen: false, inspectorOpen: false, maximized: true, activePane: "primary",
      primaryThreadId: "b", secondaryThreadId: null, itemCursorByPane: { primary: 20 },
    });
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "#/thread/b");
    store.equalizeSplits();
    expect(store.getState().splitRatio).toBe(0.5);
    store.toggleMaximized();
    expect(store.getState()).toMatchObject({
      sidebarOpen: true, inspectorOpen: true, maximized: false, activePane: "inspector", lastThreadPane: "secondary",
      activeRegion: "diff-preview", primaryThreadId: "a", secondaryThreadId: "b", splitRatio: 0.75,
      itemCursorByPane: { primary: 10, secondary: 20 },
    });
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "#/split/a/b");
  });

  it("stops at hidden edges, explicitly reveals drawers, tracks history and cycles visible panes", async () => {
    await start();
    expect(store.focusPreviousPane()).toBe(false);
    expect(store.focusPane("secondary")).toBe(false);
    expect(store.getState().toasts.at(-1)?.text).toBe("No split · Ctrl+w v");
    store.toggleSidebar();
    expect(store.focusDirection("left")).toEqual({ moved: false, pane: "primary", edgeHint: "Sidebar hidden · Space e" });
    const hint = store.getState().edgeHint!;
    expect(hint.side).toBe("left");
    store.focusDirection("left");
    expect(store.getState().edgeHint!.nonce).toBeGreaterThan(hint.nonce);
    expect(store.focusDirection("right")).toEqual({
      moved: false, pane: "primary", edgeHint: "Inspector closed · gd / gf / gb / gt",
    });
    expect(store.getState()).toMatchObject({ sidebarOpen: false, inspectorOpen: false });
    store.focusPane("sidebar");
    expect(store.getState()).toMatchObject({ sidebarOpen: true, activeRegion: "sidebar-list", edgeHint: null });
    expect(store.focusDirection("right")).toEqual({ moved: true, pane: "primary", edgeHint: null });
    store.focusPane("inspector");
    expect(store.getState()).toMatchObject({ inspectorOpen: true, previousPane: "primary", activeRegion: "diff-list" });
    expect(store.cyclePane(1)).toBe("sidebar");
    expect(store.cyclePane(-1)).toBe("inspector");
    expect(store.focusPreviousPane()).toBe(true);
    expect(store.getState().activePane).toBe("sidebar");
    store.setActivePane("primary");
    expect(store.getState().previousPane).toBe("sidebar");
  });

  it("issues fresh vertical focus requests and changes region when switching tabs", async () => {
    await start();
    expect(store.getState().activeRegion).toBe("transcript");
    expect(store.focusDirection("down")).toEqual({ pane: "primary", moved: true, edgeHint: null });
    const request = store.getState().focusRequest!;
    expect(request).toMatchObject({ pane: "primary", region: "composer" });
    store.requestFocus("primary", "composer");
    expect(store.getState().focusRequest!.nonce).toBeGreaterThan(request.nonce);
    expect(store.focusDirection("down").moved).toBe(false);
    expect(store.focusDirection("up").moved).toBe(true);
    expect(store.getState().activeRegion).toBe("transcript");
    store.focusPane("inspector");
    store.setInspectorTab("files");
    expect(store.getState().activeRegion).toBe("files-list");
    store.setActiveRegion("files-preview");
    store.focusDirection("up");
    expect(store.getState().focusRequest).toMatchObject({ pane: "inspector", region: "files-list" });
  });

  it("requests confirmation, keeps the surviving split on deletion and handles a prior shell event", async () => {
    const mock = await start();
    openSplit();
    store.requestDeleteThread("a");
    expect(store.getState()).toMatchObject({ activeModal: "delete-thread", deleteTargetThreadId: "a" });
    expect(mock.backend.deleteThread).not.toHaveBeenCalled();
    vi.mocked(mock.backend.deleteThread).mockImplementationOnce(async threadId => {
      mock.emitShell({ kind: "thread.removed", threadId, location: "active" });
    });
    expect(await store.deleteThread("a")).toEqual({ ok: true });
    expect(store.getState()).toMatchObject({
      activeModal: null, deleteTargetThreadId: null, primaryThreadId: "b", secondaryThreadId: null,
      itemCursorByPane: { primary: 20 },
    });
    expect(store.getThreadById("a")).toBeNull();
  });

  it("picks the next neighbor, then the previous neighbor, and clears the last thread", async () => {
    await start();
    store.openThread("c");
    await store.deleteThread("c");
    expect(store.getFocusedThreadId()).toBe("d");
    await store.deleteThread("d");
    expect(store.getFocusedThreadId()).toBe("b");
    await store.deleteThread("b");
    await store.deleteThread("a");
    expect(store.getFocusedThreadId()).toBeNull();
  });

  it.each(["a", "b"])("does not resurrect deleted thread %s when restoring a split", async id => {
    await start();
    openSplit();
    store.toggleMaximized();
    await store.deleteThread(id);
    store.toggleMaximized();
    expect(store.getState()).toMatchObject({
      primaryThreadId: id === "a" ? "b" : "a", secondaryThreadId: null,
      itemCursorByPane: { primary: id === "a" ? 20 : 10 },
    });
  });

  it("keeps the requested target and reports errors on failed delete and move", async () => {
    await start({
      deleteThread: vi.fn(async () => { throw new Error("denied"); }),
      moveThreadWorkspace: vi.fn(async () => { throw new Error("invalid path"); }),
    });
    store.requestDeleteThread("a");
    expect(await store.deleteThread("a")).toEqual({ ok: false, error: "denied" });
    expect(store.getState()).toMatchObject({ activeModal: "delete-thread", deleteTargetThreadId: "a", primaryThreadId: "a" });
    store.setActiveModal(null);
    expect(store.getState().deleteTargetThreadId).toBeNull();
    store.setActiveModal("move-workspace", "a");
    expect(await store.moveThreadWorkspace("a", { type: "scratch" })).toEqual({ ok: false, error: "invalid path" });
    expect(store.getState()).toMatchObject({ activeModal: "move-workspace", modalTargetThreadId: "a" });
    expect(store.getThreadById("a")?.projectId).toBe("p1");
    store.disconnect();
    expect(await store.deleteThread("a")).toMatchObject({ ok: false });
    expect(await store.moveThreadWorkspace("a", { type: "scratch" })).toMatchObject({ ok: false });
  });

  it("forwards filesystem requests and uses the returned working directory after moving", async () => {
    const result = { parentPath: "/work", entries: [{ name: "src", fullPath: "/work/src" }] };
    const browseFilesystem = vi.fn(async () => result);
    const moveThreadWorkspace = vi.fn(async () => ({ projectId: "p2", cwd: "/work/src" }));
    await start({ browseFilesystem, moveThreadWorkspace });
    expect(await store.browseFilesystem("sr", "/work")).toEqual(result);
    expect(browseFilesystem).toHaveBeenCalledWith("sr", "/work");
    const destination = { type: "directory", path: "/work/src" } as const;
    expect(await store.moveThreadWorkspace("a", destination)).toEqual({ ok: true });
    expect(moveThreadWorkspace).toHaveBeenCalledWith("a", destination);
    expect(store.getThreadById("a")?.projectId).toBe("p2");
    expect(store.getThreadCwd("a")).toBe("/work/src");
  });
});

describe("shared workspace display", () => {
  it("detects scratch titles and path segments on both platforms", () => {
    expect(isScratchProject(null)).toBe(true);
    for (const title of [" ", " scratch ", "No Project"]) {
      expect(isScratchProject({ title, workspaceRoot: "/projects" })).toBe(true);
    }
    for (const workspaceRoot of ["/home/me/.t3/scratch", "C:\\Me\\.T3\\scratch\\project"]) {
      expect(isScratchProject({ title: "custom", workspaceRoot })).toBe(true);
    }
    expect(isScratchProject({ title: "custom", workspaceRoot: "/home/me/.t3/scratchpad" })).toBe(false);
  });

  it("uses stable palette colors and initials", () => {
    const project = { title: "wave-two" };
    expect(getProjectMonogram(project)).toEqual(getProjectMonogram({ title: " wave-two " }));
    expect(getProjectMonogram(project).initials).toBe("WT");
    expect(getProjectMonogram({ title: "codex" }).initials).toBe("CO");
  });

  it("formats model slugs and reasoning levels", () => {
    expect(formatModelSlug("gemini-4-neon")).toBe("Gemini 4 Neon");
    expect(formatModelSlug("gpt-6.3-astra")).toBe("GPT-6.3 Astra");
    expect(formatModelSlug("claude-opus-5-6")).toBe("Claude Opus 5.6");
    expect(["low", "medium", "high", "xhigh", "max", "ultra", "ultrathink"].map(formatEffortLabel))
      .toEqual(["Low", "Medium", "High", "X-High", "Max", "Ultra", "Ultrathink"]);
  });

  it("prefers the instance catalog and falls back to readable model and effort labels", () => {
    const providers = [
      { instanceId: "custom", driverKind: "codex", displayName: "Local", models: [{ id: "abc", label: "My model" }] },
    ];
    expect(resolveModelDisplay({ instanceId: "custom", model: "abc", options: { reasoningEffort: "xhigh" } }, providers))
      .toEqual({
        providerId: "custom", driverKind: "codex", providerLabel: "Local", modelLabel: "My model",
        effortLabel: "X-High", rawModelId: "abc",
      });
    expect(resolveModelDisplay({ provider: "codex", model: "gpt-6.3-astra" }, providers))
      .toMatchObject({ providerId: "custom", modelLabel: "GPT-6.3 Astra", effortLabel: null });
    expect(resolveModelDisplay(null, null)).toMatchObject({ rawModelId: null, effortLabel: null });
  });
});

describe("Wave 1B store regressions", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function attach(store: WorkspaceStore, backend: BackendAdapter) {
    await (store as unknown as { attachBackend: (b: BackendAdapter) => Promise<void> }).attachBackend(backend);
  }

  async function setupStore(overrides: Partial<BackendAdapter> = {}) {
    const store = new WorkspaceStore();
    const mock = makeBackend(overrides);
    await attach(store, mock.backend);
    mock.emitShell({
      kind: "snapshot",
      snapshot: {
        sequence: 1,
        projects: [{ id: "p1", title: "Proj", workspaceRoot: "/work" } as never],
        threads: [makeThread("a"), makeThread("b"), makeThread("c")],
        archivedThreads: [],
      },
    });
    mock.emitThread("a", {
      kind: "snapshot",
      projection: { thread: makeThread("a"), runs: [], items: [] },
    });
    return { store, mock };
  }

  it("syncs latestRunId in shell threads and orders by completedAt then ordinal (BUG-P44, BUG-P45)", async () => {
    const { store, mock } = await setupStore();
    mock.emitThread("a", {
      kind: "run.upserted",
      run: {
        id: "r1",
        ordinal: 1,
        status: "completed",
        completedAt: "2026-12-22T12:05:00Z",
      },
    });
    mock.emitThread("a", {
      kind: "run.upserted",
      run: {
        id: "r2",
        ordinal: 2,
        status: "completed",
        completedAt: "2026-12-22T12:01:00Z",
      },
    });
    expect(store.getState().projections["a"]?.thread.latestRunId).toBe("r1");
    expect(store.getThreadById("a")?.latestRunId).toBe("r1");
    store.disconnect();
  });

  it("preserves pendingRoutePrimaryId on snapshot so archive.snapshot restores deep link (BUG-P46)", async () => {
    const replaceState = vi.fn();
    vi.stubGlobal("window", {
      location: { hash: "#/split/arch-1/arch-2" },
      history: { replaceState },
    });
    const store = new WorkspaceStore();
    const mock = makeBackend();
    await attach(store, mock.backend);
    mock.emitShell({
      kind: "snapshot",
      snapshot: {
        sequence: 1,
        projects: [{ id: "p1", title: "Proj", workspaceRoot: "/work" } as never],
        threads: [makeThread("a")],
        archivedThreads: [],
      },
    });
    expect(store.getState().primaryThreadId).toBe("arch-1");
    expect(store.getState().secondaryThreadId).toBe("arch-2");
    expect(replaceState).not.toHaveBeenCalled();
    mock.emitShell({
      kind: "archive.snapshot",
      threads: [
        makeThread("arch-1", { archivedAt: "2026-12-22T10:00:00Z" }),
        makeThread("arch-2", { archivedAt: "2026-12-22T10:01:00Z" }),
      ],
    });
    expect(store.getState().primaryThreadId).toBe("arch-1");
    expect(store.getState().secondaryThreadId).toBe("arch-2");
    // Once archiveSnapshotLoaded is true, a fresh snapshot without arch-1/arch-2 falls back and writes once.
    mock.emitShell({
      kind: "snapshot",
      snapshot: {
        sequence: 2,
        projects: [{ id: "p1", title: "Proj", workspaceRoot: "/work" } as never],
        threads: [makeThread("a")],
        archivedThreads: [],
      },
    });
    expect(store.getState().primaryThreadId).toBe("arch-1");
    // Remove arch-1 from archivedThreads via thread.removed, then a fresh snapshot has neither.
    mock.emitShell({ kind: "thread.removed", threadId: "arch-1", location: "archive" });
    expect(store.getState().primaryThreadId).toBe("arch-2");
    expect(replaceState).toHaveBeenCalledTimes(1);
    store.disconnect();
  });

  it("guards sendMessage and launchThread against stale backend resolution (BUG-P47)", async () => {
    let resolveSend: (() => void) | undefined;
    let resolveLaunch: ((id: string) => void) | undefined;
    const { store } = await setupStore({
      sendMessage: vi.fn(() => new Promise<void>((r) => { resolveSend = r; })),
      launchThread: vi.fn(() => new Promise<string>((r) => { resolveLaunch = r; })),
    });
    const sendPromise = store.sendMessage("a", "hello");
    const launchPromise = store.launchThread({ projectId: "p1", title: "New" });

    const nextMock = makeBackend();
    await attach(store, nextMock.backend);
    nextMock.emitShell({
      kind: "snapshot",
      snapshot: {
        sequence: 1,
        projects: [{ id: "p2", title: "Other", workspaceRoot: "/other" } as never],
        threads: [makeThread("z")],
        archivedThreads: [],
      },
    });

    resolveSend?.();
    resolveLaunch?.("stale-new-thread");
    expect(await sendPromise).toBe(false);
    await launchPromise;
    expect(store.getState().primaryThreadId).toBe("z");
    expect(store.getState().toasts).toHaveLength(0);
    store.disconnect();
  });

  it("removes pendingRollbacks entries on thread deletion (BUG-P48)", async () => {
    const { store, mock } = await setupStore({
      rollbackCheckpoint: vi.fn(async () => "rb-1"),
    });
    await store.rollbackCheckpoint("a", "scope-1", "cp-1");
    expect((store as unknown as { pendingRollbacks: Map<string, unknown> }).pendingRollbacks.has("rb-1")).toBe(true);
    mock.emitShell({ kind: "thread.removed", threadId: "a", location: "active" });
    expect((store as unknown as { pendingRollbacks: Map<string, unknown> }).pendingRollbacks.has("rb-1")).toBe(false);
    store.disconnect();
  });

  it("reports partial failures in moveThreads via toast (BUG-P49)", async () => {
    let call = 0;
    const { store } = await setupStore({
      updateThread: vi.fn(async () => {
        call += 1;
        if (call === 2) throw new Error("boom");
      }),
    });
    await store.moveThreads({
      threadIds: ["a", "b", "c"],
      targetSection: "settled",
      beforeOrderKey: null,
      afterOrderKey: null,
    });
    const toasts = store.getState().toasts;
    expect(toasts.some((t) => t.tone === "error" && t.text.includes("Moved 2 of 3 threads") && t.text.includes("boom"))).toBe(true);
    store.disconnect();
  });

  it("clears pending toast timers on disconnect/teardown and dismissToast (BUG-P50)", async () => {
    vi.useFakeTimers();
    const { store } = await setupStore();
    store.pushToast("first", "info");
    store.pushToast("second", "info");
    const firstId = store.getState().toasts[0]!.id;
    store.dismissToast(firstId);
    expect(store.getState().toasts.map((t) => t.text)).toEqual(["second"]);
    store.disconnect();
    expect((store as unknown as { toastTimers: Map<string, unknown> }).toastTimers.size).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(store.getState().toasts.map((t) => t.text)).toEqual(["second"]);
  });
});
