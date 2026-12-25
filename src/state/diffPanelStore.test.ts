import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_DIFF_PANEL_STATE,
  DIFF_PANEL_STORAGE_KEY,
  getDiffPanelState,
  getThreadDiffScope,
  getTurnSelection,
  isTestFilePath,
  reconcileTurnSelection,
  reloadDiffPanelState,
  removeDiffPanelThread,
  setDiffViewMode,
  setHideTestFiles,
  setIgnoreWhitespace,
  setThreadDiffScope,
  setTurnSelection,
  subscribeDiffPanelState,
  toggleDiffViewMode,
  toggleHideTestFiles,
  toggleIgnoreWhitespace,
} from "./diffPanelStore";

describe("diffPanelStore", () => {
  const originalLocalStorage = globalThis.localStorage;
  let storage = new Map<string, string>();

  beforeEach(() => {
    storage = new Map();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
        removeItem: (k: string) => void storage.delete(k),
      },
    });
    reloadDiffPanelState();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: originalLocalStorage });
  });

  it("persists scopes, turn selections, view mode, and filter toggles", () => {
    expect(getDiffPanelState()).toEqual(DEFAULT_DIFF_PANEL_STATE);
    const onChange = vi.fn();
    const unsub = subscribeDiffPanelState(onChange);

    setThreadDiffScope("t1", "full-thread");
    expect(getThreadDiffScope("t1")).toBe("full-thread");
    expect(getThreadDiffScope("t2")).toBe("working-tree");

    setTurnSelection("t1", { from: 2, to: 5 });
    expect(getTurnSelection("t1")).toEqual({ from: 2, to: 5 });
    expect(reconcileTurnSelection("t1", 3)).toEqual({ from: 2, to: 3 });

    setDiffViewMode("split");
    expect(toggleDiffViewMode()).toBe("unified");
    setHideTestFiles(true);
    expect(toggleHideTestFiles()).toBe(false);
    setIgnoreWhitespace(true);
    expect(toggleIgnoreWhitespace()).toBe(false);

    const raw = JSON.parse(storage.get(DIFF_PANEL_STORAGE_KEY)!);
    expect(raw.scopeByThread.t1).toBe("full-thread");
    expect(raw.turnSelectionByThread.t1).toEqual({ from: 2, to: 3 });

    removeDiffPanelThread("t1");
    expect(getThreadDiffScope("t1")).toBe("working-tree");
    expect(getTurnSelection("t1")).toBeNull();
    expect(onChange).toHaveBeenCalled();

    storage.set(DIFF_PANEL_STORAGE_KEY, "not-json");
    expect(reloadDiffPanelState()).toEqual(DEFAULT_DIFF_PANEL_STATE);
    unsub();
  });

  it("classifies test file paths accurately including Android test manifests", () => {
    expect(isTestFilePath("src/state/store.test.ts")).toBe(true);
    expect(isTestFilePath("src/components/App.spec.tsx")).toBe(true);
    expect(isTestFilePath("packages/ui/__tests__/Button.ts")).toBe(true);
    expect(isTestFilePath("a/src/androidTest/AndroidManifest.xml")).toBe(true);
    expect(isTestFilePath("app/src/debugTest/AndroidManifest.xml")).toBe(true);
    expect(isTestFilePath("app/src/test/AndroidManifest.xml")).toBe(true);
    expect(isTestFilePath("src\\foo\\bar.test.mjs")).toBe(true);

    expect(isTestFilePath("src/main/AndroidManifest.xml")).toBe(false);
    expect(isTestFilePath("src/contest/AndroidManifest.xml")).toBe(false);
    expect(isTestFilePath("src/components/App.tsx")).toBe(false);
    expect(isTestFilePath("docs/testing-guide.md")).toBe(false);
  });
});
