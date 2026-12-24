import { describe, expect, it } from "vitest";
import { orderKeyBetween, orderKeyForTimestamp, orderKeysBetween } from "./orderKeys";

describe("orderKeys (upstream-compatible lexicographical ordering)", () => {
  it("maps newer timestamps to lexicographically smaller keys", () => {
    const older = orderKeyForTimestamp(Date.parse("2026-12-20T10:00:00Z"));
    const newer = orderKeyForTimestamp(Date.parse("2026-12-20T12:00:00Z"));
    expect(newer < older).toBe(true);
    expect(newer.startsWith("0")).toBe(true);
    expect(older.startsWith("0")).toBe(true);
  });

  it("generates strictly ordered midpoints for open ends, adjacent keys, and timestamp keys", () => {
    const tNew = orderKeyForTimestamp(Date.parse("2026-12-20T12:00:00Z"));
    const tOld = orderKeyForTimestamp(Date.parse("2026-12-20T10:00:00Z"));

    const beforeNew = orderKeyBetween(null, tNew);
    expect(beforeNew < tNew).toBe(true);

    const between = orderKeyBetween(tNew, tOld);
    expect(tNew < between && between < tOld).toBe(true);

    const afterOld = orderKeyBetween(tOld, null);
    expect(tOld < afterOld).toBe(true);

    // Adjacent single letters
    const adj = orderKeyBetween("a", "b");
    expect("a" < adj && adj < "b").toBe(true);

    // Mixed 0-prefixed and plain alpha key
    const mixed = orderKeyBetween(tOld, "n");
    expect(tOld < mixed && mixed < "n").toBe(true);
  });

  it("BUG-P33: throws RangeError for degenerate all-zero keys instead of returning a larger key", () => {
    for (const k of ["", "0", "00", "000"]) {
      expect(() => orderKeyBetween(null, k)).toThrow(RangeError);
    }
    // Non-degenerate 0-prefixed keys remain strictly ordered in [0a-z] alphabet
    expect(orderKeyBetween(null, "0a") < "0a").toBe(true);
    expect(orderKeyBetween(null, "00a") < "00a").toBe(true);
  });

  it("supports repeated insertions at the same boundary and multi-key batches", () => {
    let hi = "n";
    for (let i = 0; i < 20; i++) {
      const k = orderKeyBetween(null, hi);
      expect(k < hi).toBe(true);
      hi = k;
    }

    const batch = orderKeysBetween("b", "c", 5);
    expect(batch).toHaveLength(5);
    for (let i = 0; i < batch.length; i++) {
      expect("b" < batch[i]! && batch[i]! < "c").toBe(true);
      if (i > 0) expect(batch[i - 1]! < batch[i]!).toBe(true);
    }
  });
});
