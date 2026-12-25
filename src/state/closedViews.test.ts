import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CLOSED_VIEWS_STORAGE_KEY,
  MAX_CLOSED_VIEWS,
  clearClosedViews,
  deferClosedView,
  getClosedViews,
  planNextReopen,
  reloadClosedViews,
  rememberClosedView,
  removeClosedView,
} from "./closedViews";

describe("closedViews", () => {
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
    reloadClosedViews();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: originalLocalStorage });
  });

  it("deduplicates targets, enforces max 20 LIFO entries, and persists", () => {
    rememberClosedView({ kind: "split-thread", threadId: "t1" }, { id: "r1" });
    rememberClosedView({ kind: "inspector-tab", tab: "files", filePath: "src/a.ts" }, { id: "r2" });
    rememberClosedView({ kind: "split-thread", threadId: "t1" }, { id: "r3" });

    expect(getClosedViews().map((r) => r.id)).toEqual(["r2", "r3"]);
    reloadClosedViews();
    expect(getClosedViews().map((r) => r.id)).toEqual(["r2", "r3"]);

    for (let i = 0; i < MAX_CLOSED_VIEWS + 5; i++) {
      rememberClosedView({ kind: "split-thread", threadId: `thread-${i}` }, { id: `id-${i}` });
    }
    expect(getClosedViews()).toHaveLength(MAX_CLOSED_VIEWS);
    expect(getClosedViews().at(-1)?.id).toBe(`id-${MAX_CLOSED_VIEWS + 4}`);
  });

  it("plans reopen skipping already-open targets, defers, removes, and recovers from corrupt JSON", () => {
    clearClosedViews();
    rememberClosedView({ kind: "split-thread", threadId: "t1" }, { id: "c1" });
    rememberClosedView({ kind: "inspector-tab", tab: "browser", url: "http://localhost:3000" }, { id: "c2" });
    rememberClosedView({ kind: "split-thread", threadId: "t2" }, { id: "c3" });

    const plan = planNextReopen((view) => view.kind === "split-thread" && view.threadId === "t2");
    expect(plan.record?.id).toBe("c2");
    expect(plan.droppedIds).toEqual(["c3"]);

    expect(deferClosedView("c3")).toBe(true);
    expect(getClosedViews().map((r) => r.id)).toEqual(["c3", "c1", "c2"]);

    expect(removeClosedView("c2")).toBe(true);
    expect(removeClosedView("missing")).toBe(false);

    storage.set(CLOSED_VIEWS_STORAGE_KEY, "{corrupt");
    expect(reloadClosedViews()).toEqual([]);
  });
});
