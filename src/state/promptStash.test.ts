import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_STASH_ENTRIES,
  MAX_STASH_ENTRY_ATTACHMENT_CHARS,
  PROMPT_STASH_STORAGE_KEY,
  clearPromptStash,
  detachPromptStashStorageListener,
  getStashEntries,
  mergePromptWithStash,
  partitionStashAttachments,
  popStashEntry,
  reloadPromptStash,
  removeStashEntry,
  stashEntry,
  subscribePromptStash,
} from "./promptStash";

describe("promptStash", () => {
  const originalLocalStorage = globalThis.localStorage;
  const originalWindow = globalThis.window;
  let storage = new Map<string, string>();
  let storageHandlers = new Set<(event: StorageEvent) => void>();

  beforeEach(() => {
    storage = new Map();
    storageHandlers = new Set();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
        removeItem: (k: string) => void storage.delete(k),
      },
    });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        addEventListener: (name: string, fn: (e: StorageEvent) => void) => {
          if (name === "storage") storageHandlers.add(fn);
        },
        removeEventListener: (name: string, fn: (e: StorageEvent) => void) => {
          if (name === "storage") storageHandlers.delete(fn);
        },
      },
    });
    reloadPromptStash();
  });

  afterEach(() => {
    detachPromptStashStorageListener();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: originalLocalStorage });
    Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
  });

  it("stashes, pops, removes, merges prompts, and persists across reloads", () => {
    const res = stashEntry({
      id: "s1",
      createdAt: "2026-12-24T00:00:00.000Z",
      prompt: "First draft",
    });
    expect(res.ok).toBe(true);
    expect(getStashEntries()).toHaveLength(1);

    const res2 = stashEntry({
      id: "s2",
      createdAt: "2026-12-24T00:01:00.000Z",
      prompt: "Second draft",
    });
    expect(res2.ok).toBe(true);
    expect(getStashEntries().map((e) => e.id)).toEqual(["s2", "s1"]);

    reloadPromptStash();
    expect(getStashEntries().map((e) => e.id)).toEqual(["s2", "s1"]);

    expect(popStashEntry()?.id).toBe("s2");
    expect(removeStashEntry("s1")).toBe(true);
    expect(removeStashEntry("s1")).toBe(false);
    expect(getStashEntries()).toEqual([]);

    expect(mergePromptWithStash("", "Restored")).toBe("Restored");
    expect(mergePromptWithStash("Current", "Restored")).toBe("Current\n\nRestored");
    expect(mergePromptWithStash("Current", "")).toBe("Current");
  });

  it("partitions oversized attachments into droppedImageNames", () => {
    const big = "x".repeat(MAX_STASH_ENTRY_ATTACHMENT_CHARS - 10);
    const small = "y".repeat(20);
    const result = partitionStashAttachments([
      { name: "first.png", mimeType: "image/png", dataUrl: big },
      { name: "too-big.png", mimeType: "image/png", dataUrl: small },
      { name: "meta-only.txt", mimeType: "text/plain" },
    ]);
    expect(result.kept.map((a) => a.name)).toEqual(["first.png", "meta-only.txt"]);
    expect(result.droppedImageNames).toEqual(["too-big.png"]);
  });

  it("enforces 100-entry cap without silently evicting", () => {
    const seeded = Array.from({ length: MAX_STASH_ENTRIES }, (_, i) => ({
      id: `e-${i}`,
      createdAt: "2026-12-24T00:00:00.000Z",
      prompt: `Draft ${i}`,
      attachments: [],
      droppedImageNames: [],
    }));
    storage.set(PROMPT_STASH_STORAGE_KEY, JSON.stringify(seeded));
    reloadPromptStash();

    const overflow = stashEntry({ prompt: "One too many" });
    expect(overflow.ok).toBe(false);
    expect(overflow.error).toContain("100");
    expect(getStashEntries()).toHaveLength(MAX_STASH_ENTRIES);
  });

  it("returns ok:false on QuotaExceededError without mutating state", () => {
    stashEntry({ id: "safe", prompt: "Keep me" });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: () => {
          const err = new Error("quota");
          err.name = "QuotaExceededError";
          throw err;
        },
        removeItem: (k: string) => void storage.delete(k),
      },
    });

    const failed = stashEntry({ prompt: "Will fail" });
    expect(failed.ok).toBe(false);
    expect(failed.error).toMatch(/quota/i);
    expect(getStashEntries().map((e) => e.id)).toEqual(["safe"]);
    expect(clearPromptStash()).toBe(false);
  });

  it("syncs cross-tab storage events", () => {
    const onChange = vi.fn();
    const unsub = subscribePromptStash(onChange);
    const remote = [
      {
        id: "remote-1",
        createdAt: "2026-12-24T01:00:00.000Z",
        prompt: "From another tab",
        attachments: [],
        droppedImageNames: [],
      },
    ];
    storage.set(PROMPT_STASH_STORAGE_KEY, JSON.stringify(remote));
    for (const handler of storageHandlers) {
      handler({ key: PROMPT_STASH_STORAGE_KEY } as StorageEvent);
    }
    expect(getStashEntries().map((e) => e.id)).toEqual(["remote-1"]);
    expect(onChange).toHaveBeenCalledTimes(1);
    unsub();
  });
});
