import { describe, expect, it } from "vitest";
import { blockOrder, items, moveBlock, resetDetails, toggleItem, visibility } from "./threadDetails";

describe("thread details preferences", () => {
  it("uses T3's defaults after reset", () => {
    const shown = visibility(resetDetails);
    expect(Object.keys(shown)).toHaveLength(16);
    expect(items.filter(([id]) => !shown[id]).map(([id]) => id)).toEqual([
      "gitActions",
      "tasks",
      "usage",
      "context",
      "machineLoad",
    ]);
    expect(shown).toEqual(visibility({}));
    expect(blockOrder(resetDetails.threadDetailsOrder)).toHaveLength(14);
  });
  it("keeps older choices until the corresponding row is changed", () => {
    const legacy = {
      threadDetailsUsageEnabled: true,
      threadDetailsItems: { environment: false, gitActions: false },
    };
    expect(visibility(legacy)).toMatchObject({
      workspace: false,
      repositories: false,
      context: true,
      usage: true,
    });
    for (const [id] of items) {
      const before = visibility(legacy);
      const next = { ...legacy, ...toggleItem(legacy, id) };
      expect(visibility(next)).toEqual({ ...before, [id]: !before[id] });
      expect(visibility({ ...next, ...toggleItem(next, id) })).toEqual(before);
    }
  });
  it("shares movement, but not visibility, across grouped items", () => {
    const saved = moveBlock([], "relationships", "git").threadDetailsOrder;
    expect(saved.slice(4, 8)).toEqual(["branch", "relationships", "git", "repositories"]);
    expect(moveBlock(saved, "relationships", "servers").threadDetailsOrder).toEqual([
      "environment",
      "workspace",
      "openIn",
      "scripts",
      "branch",
      "git",
      "repositories",
      "servers",
      "relationships",
      "automations",
      "tasks",
      "usage",
      "context",
      "machineLoad",
    ]);
    expect(moveBlock(saved, "relationships", "automations").threadDetailsOrder).toEqual([]);
    expect(visibility(toggleItem({}, "lineage"))).toMatchObject({ lineage: false, sideChats: true });
  });
  it("reconciles partial orders and preserves future rows when saving a change", () => {
    const partial = ["environment", "machineLoad", "environment", "newRow"];
    expect(blockOrder(partial)).toEqual(blockOrder());
    expect(moveBlock(partial, "machineLoad", "workspace").threadDetailsOrder).toEqual([
      "environment",
      "machineLoad",
      ...blockOrder().slice(1, -1),
      "newRow",
    ]);
    expect(toggleItem({ threadDetailsItems: { newRow: false } }, "usage").threadDetailsItems.newRow).toBe(
      false,
    );
  });
});
