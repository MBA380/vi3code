import { describe, expect, it } from "vitest";
import type { ProjectShell, ThreadShell } from "../protocol/types";
import { buildSidebarRows, isListedSidebarThread } from "./Sidebar";

const projectA: ProjectShell = {
  id: "proj-a",
  title: "vi3code",
  workspaceRoot: "/home/mba/Projects/vi3code",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
};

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
    lastVisitedAt: "2026-12-20T10:00:00Z",
    pinnedAt: null,
    settledAt: null,
    archivedAt: null,
    pendingRuntimeRequest: null,
    ...overrides,
  };
}

describe("Sidebar (T3 Code default view + subagent filtering)", () => {
  it("excludes subagents, side chats, workflow steps, and delegated-task IDs", () => {
    const parent = makeThread({ id: "thr-parent", title: "Parent" });
    const subagent = makeThread({
      id: "thr-sub",
      title: "Subagent",
      lineage: { parentThreadId: "thr-parent", relationshipToParent: "subagent" },
    });
    const delegatedById = makeThread({
      id: "thread:delegated-task:abc123",
      title: "Delegated task",
    });
    const sideChat = makeThread({
      id: "thr-side",
      title: "Side chat",
      lineage: { parentThreadId: "thr-parent", sideChat: true },
    });
    const workflow = makeThread({
      id: "thr-wf",
      title: "Workflow step",
      lineage: { parentThreadId: "thr-parent", workflowStep: true },
    });
    const fork = makeThread({
      id: "thr-fork",
      title: "User fork",
      lineage: { parentThreadId: "thr-parent", relationshipToParent: "fork" },
    });

    expect(isListedSidebarThread(parent)).toBe(true);
    expect(isListedSidebarThread(fork)).toBe(true);
    expect(isListedSidebarThread(subagent)).toBe(false);
    expect(isListedSidebarThread(delegatedById)).toBe(false);
    expect(isListedSidebarThread(sideChat)).toBe(false);
    expect(isListedSidebarThread(workflow)).toBe(false);
  });

  it("partitions Pinned -> Active (including waiting) -> Working shelf -> Settled shelf in upstream order", () => {
    const pinned = makeThread({
      id: "t-pin",
      title: "Pinned roadmap",
      pinnedAt: "2026-12-20T11:00:00Z",
      updatedAt: "2026-12-20T09:00:00Z",
    });
    const olderActive = makeThread({
      id: "t-old",
      title: "Older active",
      updatedAt: "2026-12-20T10:00:00Z",
    });
    const newerActive = makeThread({
      id: "t-new",
      title: "Newer active",
      updatedAt: "2026-12-20T12:00:00Z",
    });
    const waitingWhileRunning = makeThread({
      id: "t-wait",
      title: "Needs approval",
      status: "running",
      pendingRuntimeRequest: { id: "req-1", kind: "approval" },
      updatedAt: "2026-12-20T12:30:00Z",
    });
    const working = makeThread({
      id: "t-work",
      title: "Working agent",
      status: "running",
      latestRunStartedAt: "2026-12-20T12:40:00Z",
      updatedAt: "2026-12-20T12:40:00Z",
    });
    const settled = makeThread({
      id: "t-settled",
      title: "Done thread",
      settledAt: "2026-12-20T11:30:00Z",
      updatedAt: "2026-12-20T11:30:00Z",
    });
    const hiddenSub = makeThread({
      id: "t-sub",
      title: "Hidden subagent",
      status: "running",
      lineage: { parentThreadId: "t-work", relationshipToParent: "subagent" },
    });

    const { rows, indexedThreads } = buildSidebarRows(
      [projectA],
      [olderActive, settled, working, pinned, hiddenSub, waitingWhileRunning, newerActive],
      [],
      "all",
      "",
      {},
      "activity",
      true,
      false,
    );

    expect(
      rows.map((r) =>
        r.kind === "shelf"
          ? `shelf:${r.shelf}:${r.count}:${r.open}`
          : r.kind === "thread"
            ? `${r.section}:${r.thread.id}`
            : `project:${r.project.id}`,
      ),
    ).toEqual([
      "pinned:t-pin",
      "active:t-wait",
      "active:t-new",
      "active:t-old",
      "shelf:working:1:true",
      "working:t-work",
      "shelf:settled:1:false",
    ]);

    // Quick-jump indices 1..9 cover visible threads in visual order
    expect(indexedThreads.map((t) => t.id)).toEqual([
      "t-pin",
      "t-wait",
      "t-new",
      "t-old",
      "t-work",
    ]);

    // Expanding settled shelf reveals settled threads
    const expanded = buildSidebarRows(
      [projectA],
      [olderActive, settled, working, pinned, hiddenSub, waitingWhileRunning, newerActive],
      [],
      "all",
      "",
      {},
      "activity",
      false,
      true,
    );
    expect(
      expanded.rows.map((r) =>
        r.kind === "shelf"
          ? `shelf:${r.shelf}:${r.count}:${r.open}`
          : r.kind === "thread"
            ? `${r.section}:${r.thread.id}`
            : `project:${r.project.id}`,
      ),
    ).toEqual([
      "pinned:t-pin",
      "active:t-wait",
      "active:t-new",
      "active:t-old",
      "shelf:working:1:false",
      "shelf:settled:1:true",
      "settled:t-settled",
    ]);
  });
});
