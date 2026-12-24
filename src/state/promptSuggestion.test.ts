import { describe, expect, it, vi } from "vitest";
import type { PromptSuggestion, ThreadProjection, ThreadRunRecord, ThreadShell } from "../protocol/types";
import { clearDismissedSuggestions, compareRuns, suggestionRunId, suggestionStream } from "./promptSuggestion";

const thread = { id: "t", status: "idle", latestRunId: "first" } as ThreadShell;
const first: ThreadRunRecord = {
  id: "first",
  ordinal: 1,
  status: "completed",
  completedAt: "2026-12-22T10:01:00Z",
};
const second: ThreadRunRecord = {
  id: "second",
  ordinal: 2,
  status: "completed",
  completedAt: "2026-12-22T10:02:00Z",
};
const detail: ThreadProjection = {
  // T3's AppThread has no shell status when the detail snapshot first arrives.
  thread: { id: thread.id } as ThreadShell,
  runs: [first],
  items: [],
};

describe("follow-up suggestions", () => {
  it("requires the completed run and suppresses old results while detail catches up", () => {
    expect(suggestionRunId(thread)).toBeNull();
    expect(suggestionRunId(thread, detail)).toBe("first");
    const next = { ...thread, latestRunId: "second" };
    expect(suggestionRunId(next, detail)).toBeNull();
    expect(suggestionRunId(next, { ...detail, runs: [second, first] })).toBe("second");
    expect(suggestionRunId(thread, { ...detail, runs: [first, second] })).toBe("second");
    expect(suggestionRunId(next, { ...detail, thread: { ...thread, id: "other" } })).toBeNull();
  });

  it.each([
    "queued",
    "preparing",
    "starting",
    "running",
    "waiting",
    "interrupted",
    "failed",
    "cancelled",
  ] as const)("hides the preceding suggestion during or after a %s turn", (status) => {
    const run = { ...second, status, startedAt: "2026-12-22T10:01:01Z" };
    expect(suggestionRunId(thread, { ...detail, runs: [first, run] })).toBeNull();
  });

  it("keeps pending approvals and questions clear of predictions", () => {
    expect(suggestionRunId({ ...thread, activeRunId: "second" }, detail)).toBeNull();
    expect(suggestionRunId({ ...thread, status: "running" }, detail)).toBeNull();
    expect(
      suggestionRunId(thread, {
        ...detail,
        runtimeRequests: [{ id: "req", kind: "user_input", status: "pending" }],
      }),
    ).toBeNull();
  });

  it("skips confirmed rollbacks and cancellations before execution, including after queue reorder", () => {
    const rolledBack = { ...second, status: "rolled_back" as const };
    const cancelled = { id: "third", ordinal: 3, status: "cancelled" as const, startedAt: null };
    const shell = { ...thread, latestRunId: "third", status: "cancelled" as const };
    expect(suggestionRunId(shell, { ...detail, runs: [first, rolledBack] })).toBeNull();
    expect(suggestionRunId(shell, { ...detail, runs: [first, rolledBack, cancelled] })).toBe("first");
    expect(suggestionRunId(thread, { ...detail, runs: [{ ...first, ordinal: 3 }, second] })).toBe("second");
    expect(suggestionRunId(thread, { ...detail, runs: [{ ...first, status: "rolled_back" }] })).toBeNull();
  });

  it("falls back to ordinal when completedAt is missing or invalid", () => {
    const noTs1: ThreadRunRecord = { id: "r1", ordinal: 1, status: "completed" };
    const noTs2: ThreadRunRecord = { id: "r2", ordinal: 2, status: "completed", completedAt: "invalid" };
    const withTs3: ThreadRunRecord = { id: "r3", ordinal: 3, status: "completed", completedAt: "2026-12-22T10:00:00Z" };
    const t = { id: "t", status: "idle", latestRunId: "r2" } as ThreadShell;
    expect(suggestionRunId(t, { ...detail, runs: [noTs2, noTs1] })).toBe("r2");
    expect(suggestionRunId({ ...t, latestRunId: "r3" }, { ...detail, runs: [noTs1, withTs3, noTs2] })).toBe("r3");
  });

  it("buffers early delivery, survives a late previous prediction, and clears on null or unmount", () => {
    const subscriptions: Array<(s: PromptSuggestion | null) => void> = [];
    const stop = vi.fn();
    const stream = suggestionStream(
      {
        subscribePromptSuggestion: (_, cb) => {
          subscriptions.push(cb);
          return stop;
        },
      },
      thread.id,
    );
    const unsubscribe = stream.subscribe(vi.fn());
    const early = { runId: "second", text: "New" };
    const late = { runId: "first", text: "Old" };
    subscriptions[0](early);
    expect(stream.get(null)).toBeNull();
    subscriptions[0](late);
    expect(stream.get("second")).toBe(early);
    subscriptions[0](null);
    expect(stream.get("first")).toBeNull();
    expect(stream.get("second")).toBeNull();
    subscriptions[0](early);
    unsubscribe();
    expect(stop).toHaveBeenCalledOnce();
    expect(stream.get("second")).toBeNull();
    const unsubscribeAgain = stream.subscribe(vi.fn());
    subscriptions[1](early);
    subscriptions[0](null);
    expect(stream.get("second")).toBe(early);
    unsubscribeAgain();
  });

  it("compares runs by completedAt then ordinal and clears dismissed entries safely", () => {
    const earlierOrdinalLaterFinish: ThreadRunRecord = {
      id: "r1",
      ordinal: 1,
      status: "completed",
      completedAt: "2026-12-22T10:05:00Z",
    };
    const laterOrdinalEarlierFinish: ThreadRunRecord = {
      id: "r2",
      ordinal: 2,
      status: "completed",
      completedAt: "2026-12-22T10:01:00Z",
    };
    expect(compareRuns(earlierOrdinalLaterFinish, laterOrdinalEarlierFinish)).toBeGreaterThan(0);
    expect(() => clearDismissedSuggestions("t")).not.toThrow();
    expect(() => clearDismissedSuggestions()).not.toThrow();
  });
});
