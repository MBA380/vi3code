import { describe, expect, it } from "vitest";
import {
  STOCK_SIDEBAR_ROW_LAYOUT,
  STOCK_SIDEBAR_ROW_LAYOUT_CONFIG,
  addSidebarRowSpacer,
  buildSidebarRowLayoutPatch,
  isDefaultSidebarRowLayout,
  isItemHidden,
  isSameHeightRowLayout,
  moveSidebarRowToken,
  normalizeSidebarRowLayout,
  parseSidebarRowToken,
  removeSidebarRowSpacer,
  serializeSidebarRowLayout,
  setSidebarRowHeightMode,
  setSidebarRowItemForm,
} from "./sidebarRowLayout";

describe("sidebarRowLayout", () => {
  it("falls back to the stock T3 Code layout for missing or empty configs", () => {
    expect(serializeSidebarRowLayout(normalizeSidebarRowLayout(undefined))).toEqual(
      STOCK_SIDEBAR_ROW_LAYOUT_CONFIG,
    );
    expect(serializeSidebarRowLayout(normalizeSidebarRowLayout(null))).toEqual(
      STOCK_SIDEBAR_ROW_LAYOUT_CONFIG,
    );
    expect(serializeSidebarRowLayout(normalizeSidebarRowLayout({}))).toEqual(
      STOCK_SIDEBAR_ROW_LAYOUT_CONFIG,
    );
    expect(isDefaultSidebarRowLayout(STOCK_SIDEBAR_ROW_LAYOUT)).toBe(true);
    expect(isSameHeightRowLayout(STOCK_SIDEBAR_ROW_LAYOUT)).toBe(false);
  });

  it("round-trips T3 Code client-settings.json layout verbatim", () => {
    const t3Saved = {
      top: ["projectIcon", "projectName", "spacer", "time"],
      middle: ["title:truncate"],
      bottom: [
        "environment:wide",
        "branch:compact",
        "spacer",
        "terminals",
        "subagents",
        "pullRequest",
        "issues",
        "agents",
      ],
      hidden: [],
      keep: [],
    };
    const normalized = normalizeSidebarRowLayout(t3Saved);
    expect(serializeSidebarRowLayout(normalized)).toEqual(t3Saved);
    expect(isDefaultSidebarRowLayout(normalized)).toBe(false);
    expect(isItemHidden(normalized, "branch")).toBe(false);
  });

  it("never allows title to be hidden and strips spacers from hidden", () => {
    const normalized = normalizeSidebarRowLayout({
      top: ["projectIcon"],
      middle: [],
      bottom: ["environment:compact"],
      hidden: ["title:wrap", "spacer", "branch:compact"],
    });
    expect(isItemHidden(normalized, "title")).toBe(false);
    expect(normalized.middle).toEqual([{ id: "title", form: "wrap" }]);
    expect(normalized.hidden.some((t) => t.id === "spacer")).toBe(false);

    const attemptedHide = moveSidebarRowToken(normalized, "middle", 0, "hidden", 0);
    expect(attemptedHide).toBe(normalized);
  });

  it("deduplicates items, normalizes invalid forms, and places omitted items in hidden", () => {
    const normalized = normalizeSidebarRowLayout({
      top: ["projectIcon", "projectIcon", "unknownItem", "branch:bogus"],
      middle: ["title:invalid"],
      bottom: ["environment"],
      hidden: [],
      keep: ["bottom", "bogus", "middle"],
    });
    const serialized = serializeSidebarRowLayout(normalized);
    expect(serialized.top).toEqual(["projectIcon", "branch:wide"]);
    expect(serialized.middle).toEqual(["title:truncate"]);
    expect(serialized.bottom).toEqual(["environment:wide"]);
    expect(serialized.keep).toEqual(["middle", "bottom"]);
    expect(isSameHeightRowLayout(normalized)).toBe(true);
    // All 11 unique items must appear exactly once across all zones
    const allItems = [
      ...serialized.top,
      ...serialized.middle,
      ...serialized.bottom,
      ...serialized.hidden,
    ].filter((t) => t !== "spacer");
    expect(allItems).toHaveLength(11);
    expect(new Set(allItems.map((t) => t.split(":")[0])).size).toBe(11);
  });

  it("reorders tokens within a zone and across zones accurately", () => {
    // Move branch from hidden to bottom index 1 (right after environment)
    const withBranch = moveSidebarRowToken(STOCK_SIDEBAR_ROW_LAYOUT, "hidden", 0, "bottom", 1);
    expect(serializeSidebarRowLayout(withBranch).bottom.slice(0, 3)).toEqual([
      "environment:wide",
      "branch:wide",
      "spacer",
    ]);
    expect(withBranch.hidden).toEqual([]);

    // Reorder forward within top: move projectIcon (0) after projectName (index 2)
    const swappedTop = moveSidebarRowToken(withBranch, "top", 0, "top", 2);
    expect(serializeSidebarRowLayout(swappedTop).top).toEqual([
      "projectName",
      "projectIcon",
      "spacer",
      "time",
    ]);

    // Reorder backward within top: move time (3) to start (0)
    const timeFirst = moveSidebarRowToken(swappedTop, "top", 3, "top", 0);
    expect(serializeSidebarRowLayout(timeFirst).top).toEqual([
      "time",
      "projectName",
      "projectIcon",
      "spacer",
    ]);
  });

  it("supports adding, moving, and removing multiple spacers", () => {
    let layout = addSidebarRowSpacer(STOCK_SIDEBAR_ROW_LAYOUT, "bottom");
    expect(layout.bottom.filter((t) => t.id === "spacer")).toHaveLength(2);

    // Dragging a spacer into hidden removes it cleanly
    const lastIdx = layout.bottom.length - 1;
    layout = moveSidebarRowToken(layout, "bottom", lastIdx, "hidden", 0);
    expect(layout.bottom.filter((t) => t.id === "spacer")).toHaveLength(1);
    expect(layout.hidden.some((t) => t.id === "spacer")).toBe(false);

    // Explicit removeSpacer removes only spacer tokens
    const spacerIdx = layout.bottom.findIndex((t) => t.id === "spacer");
    const removed = removeSidebarRowSpacer(layout, "bottom", spacerIdx);
    expect(removed.bottom.some((t) => t.id === "spacer")).toBe(false);
    // Calling removeSpacer on a non-spacer is a no-op
    expect(removeSidebarRowSpacer(removed, "bottom", 0)).toBe(removed);
  });

  it("updates item forms, row height mode, and builds persistence patches", () => {
    let layout = moveSidebarRowToken(STOCK_SIDEBAR_ROW_LAYOUT, "hidden", 0, "bottom", 1);
    layout = setSidebarRowItemForm(layout, "branch", "compact");
    layout = setSidebarRowItemForm(layout, "environment", "compact");
    layout = setSidebarRowItemForm(layout, "title", "wrap");
    layout = setSidebarRowHeightMode(layout, "same");

    const patch = buildSidebarRowLayoutPatch(layout, "2026-12-23T19:45:00.000Z");
    expect(patch.sidebarRowLayoutSetAt).toBe("2026-12-23T19:45:00.000Z");
    expect(patch.sidebarRowLayout).toEqual({
      top: ["projectIcon", "projectName", "spacer", "time"],
      middle: ["title:wrap"],
      bottom: [
        "environment:compact",
        "branch:compact",
        "spacer",
        "terminals",
        "subagents",
        "pullRequest",
        "issues",
        "agents",
      ],
      hidden: [],
      keep: ["middle", "bottom"],
    });

    const backToFit = setSidebarRowHeightMode(layout, "fit");
    expect(backToFit.keep).toEqual([]);
    expect(isSameHeightRowLayout(backToFit)).toBe(false);
  });

  it("trims whitespace around ':' in parseSidebarRowToken and preserves reference on no-op move (BUG-S15)", () => {
    expect(parseSidebarRowToken("  branch : compact  ")).toEqual({ id: "branch", form: "compact" });
    expect(parseSidebarRowToken(" title : wrap ")).toEqual({ id: "title", form: "wrap" });
    expect(moveSidebarRowToken(STOCK_SIDEBAR_ROW_LAYOUT, "top", 1, "top", 1)).toBe(STOCK_SIDEBAR_ROW_LAYOUT);
    expect(moveSidebarRowToken(STOCK_SIDEBAR_ROW_LAYOUT, "top", 1, "top", 2)).toBe(STOCK_SIDEBAR_ROW_LAYOUT);
  });
});
