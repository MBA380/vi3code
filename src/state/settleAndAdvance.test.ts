import { afterEach, describe, expect, it, vi } from "vitest";
import {
  beginSettling,
  clearSettlingGuard,
  endSettling,
  isThreadSettling,
  planForwardNavigation,
  withSettlingGuard,
} from "./settleAndAdvance";

describe("settleAndAdvance", () => {
  afterEach(() => {
    clearSettlingGuard();
  });

  it("scans forward with wrap skipping ineligible rows and returns null at inbox zero", () => {
    const rows = [
      { id: "a", active: true },
      { id: "b", active: false },
      { id: "c", active: false },
      { id: "d", active: true },
    ];

    expect(planForwardNavigation(rows, "a", (r) => r.active)?.id).toBe("d");
    expect(planForwardNavigation(rows, "d", (r) => r.active)?.id).toBe("a");
    expect(planForwardNavigation(rows, null, (r) => r.active)?.id).toBe("a");

    // Only current thread is eligible -> inbox zero (never returns current itself)
    expect(planForwardNavigation([{ id: "only", active: true }], "only", (r) => r.active)).toBeNull();
    expect(planForwardNavigation(rows, "a", (r) => r.id === "a")).toBeNull();
    expect(planForwardNavigation([], "a", () => true)).toBeNull();
  });

  it("guards against concurrent duplicate settle operations and clears on failure", async () => {
    expect(beginSettling("t1")).toBe(true);
    expect(isThreadSettling("t1")).toBe(true);
    expect(beginSettling("t1")).toBe(false);

    const dup = await withSettlingGuard("t1", async () => "should-not-run");
    expect(dup).toEqual({ skipped: true });

    endSettling("t1");
    expect(isThreadSettling("t1")).toBe(false);

    const op = vi.fn().mockRejectedValueOnce(new Error("rpc failed"));
    await expect(withSettlingGuard("t1", op)).rejects.toThrow("rpc failed");
    expect(isThreadSettling("t1")).toBe(false);
  });
});
