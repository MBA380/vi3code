import { describe, expect, it } from "vitest";
import { currentContext } from "../protocol/threadDetails";
import type { ThreadShell } from "../protocol/types";
import { formatEditorLabel, partitionThreadFamily, selectThreadTasks } from "./ThreadContextRail";

function makeThread(overrides: Partial<ThreadShell> & { id: string; title: string }): ThreadShell {
  return {
    projectId: "proj-a",
    branch: "main",
    worktreePath: null,
    status: "idle",
    interactionMode: "default",
    runtimeMode: "full-access",
    createdAt: "2026-12-20T10:00:00Z",
    updatedAt: "2026-12-20T10:00:00Z",
    ...overrides,
  };
}

describe("ThreadContextRail helpers", () => {
  it("uses the active provider thread, including after a switch or reset", () => {
    const thread = makeThread({ id: "t", title: "Chat", providerInstanceId: "codex" });
    const projection = {
      thread, items: [], providerContexts: [
        { id: "old", providerInstanceId: "codex", lastRunOrdinal: 1, contextUsage: { usedTokens: 100 } },
        { id: "new", providerInstanceId: "codex", lastRunOrdinal: 2, contextUsage: { usedTokens: 300 } },
        { id: "other", providerInstanceId: "other", lastRunOrdinal: 3, contextUsage: { usedTokens: 400 } },
      ],
    };
    expect(currentContext(thread, projection)?.usedTokens).toBe(300);
    expect(currentContext({ ...thread, activeProviderThreadId: "old" }, projection)?.usedTokens).toBe(100);
    expect(currentContext({ ...thread, activeProviderThreadId: "reset" }, projection)).toBeUndefined();
  });

  it("formats editor IDs cleanly", () => {
    expect(formatEditorLabel("zed")).toBe("Zed");
    expect(formatEditorLabel("vscode")).toBe("VS Code");
    expect(formatEditorLabel("file-manager")).toBe("File Manager");
    expect(formatEditorLabel("custom-ide")).toBe("Custom Ide");
  });

  it("partitions active agents, previous agents, forks, side chats, and ignores unrelated threads", () => {
    const root = makeThread({ id: "t-root", title: "Root thread" });
    const runningSub = makeThread({
      id: "t-sub-run",
      title: "Running subagent",
      status: "running",
      lineage: { rootThreadId: "t-root", parentThreadId: "t-root", relationshipToParent: "subagent" },
      updatedAt: "2026-12-20T12:00:00Z",
    });
    const doneSub1 = makeThread({
      id: "t-sub-1",
      title: "Older audit",
      status: "completed",
      lineage: { rootThreadId: "t-root", parentThreadId: "t-root", relationshipToParent: "subagent" },
      updatedAt: "2026-12-20T11:00:00Z",
    });
    const doneSub2 = makeThread({
      id: "t-sub-2",
      title: "Newer audit",
      status: "completed",
      lineage: { rootThreadId: "t-root", parentThreadId: "t-root", relationshipToParent: "subagent" },
      updatedAt: "2026-12-20T11:30:00Z",
    });
    const sideChat = makeThread({
      id: "t-side",
      title: "Side chat",
      status: "completed",
      lineage: {
        rootThreadId: "t-root",
        parentThreadId: "t-root",
        relationshipToParent: "fork",
        sideChat: true,
      },
    });
    const regularFork = makeThread({
      id: "t-fork",
      title: "Forked branch",
      status: "idle",
      lineage: { rootThreadId: "t-root", parentThreadId: "t-root", relationshipToParent: "fork" },
    });
    const unrelated = makeThread({ id: "t-other", title: "Unrelated thread" });

    const family = partitionThreadFamily(root, [
      root,
      doneSub1,
      runningSub,
      sideChat,
      regularFork,
      doneSub2,
      unrelated,
    ]);

    expect(family.parent).toBeNull();
    expect(family.activeAgents.map((t) => t.id)).toEqual(["t-sub-run"]);
    expect(family.previousAgents.map((t) => t.id)).toEqual(["t-sub-2", "t-sub-1"]);
    expect(family.sideChats.map((t) => t.id)).toEqual(["t-side"]);
    expect(family.forks.map((t) => t.id)).toEqual(["t-fork"]);
  });

  it("downgrades stale in_progress/running task steps to pending once their reporting run is no longer active", () => {
    const idleThread = makeThread({ id: "t-1", title: "Chat", status: "idle" });
    const projection = {
      thread: idleThread,
      items: [],
      runs: [
        { id: "run-1", ordinal: 1, status: "completed" as const },
        { id: "run-2", ordinal: 2, status: "running" as const },
      ],
      plans: [
        {
          id: "plan-1",
          kind: "todo_list",
          status: "active",
          runId: "run-1",
          reportedByRunId: "run-1",
          steps: [
            { text: "Step 1", status: "completed" },
            { text: "Step 2", status: "running" },
            { text: "Step 3", status: "in_progress" },
          ],
        },
      ],
    };

    // Even when a newer run (run-2) is active, plan-1 was reported by completed run-1 -> no stale spinners
    expect(selectThreadTasks(idleThread, projection)).toEqual([
      { step: "Step 1", status: "completed" },
      { step: "Step 2", status: "pending" },
      { step: "Step 3", status: "pending" },
    ]);

    // When the reporting run itself is active, keep running/in_progress live
    const activeProjection = {
      ...projection,
      runs: [{ id: "run-1", ordinal: 1, status: "running" as const }],
    };
    expect(selectThreadTasks(idleThread, activeProjection)).toEqual([
      { step: "Step 1", status: "completed" },
      { step: "Step 2", status: "running" },
      { step: "Step 3", status: "in_progress" },
    ]);

    // Prefers the todo_list from the highest run ordinal over an earlier run or proposed_plan
    const multiPlan = {
      thread: idleThread,
      items: [],
      runs: [
        { id: "run-1", ordinal: 1, status: "completed" as const },
        { id: "run-2", ordinal: 2, status: "completed" as const },
      ],
      plans: [
        {
          id: "plan-newer",
          kind: "todo_list",
          status: "active",
          runId: "run-2",
          steps: [{ text: "Newer step", status: "completed" }],
        },
        {
          id: "plan-older",
          kind: "todo_list",
          status: "active",
          runId: "run-1",
          steps: [{ text: "Older step", status: "in_progress" }],
        },
        {
          id: "plan-md",
          kind: "proposed_plan",
          status: "active",
          runId: "run-2",
          markdown: "- [~] Proposed markdown step",
        },
      ],
    };
    expect(selectThreadTasks(idleThread, multiPlan)).toEqual([{ step: "Newer step", status: "completed" }]);
  });
});
