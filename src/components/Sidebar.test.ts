import { parentIndex, sidebarKey } from "../vim/navigation";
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
            : r.kind === "group"
              ? `group:${r.group.id}`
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
            : r.kind === "group"
              ? `group:${r.group.id}`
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

describe("sidebar navigation", () => {
  const projectB = { ...projectA, id: "proj-b", title: "Second" };
  const alpha = makeThread({ id: "a", title: "Alpha" });
  const beta = makeThread({ id: "b", title: "Beta", projectId: projectB.id });
  const settled = makeThread({ id: "old", title: "Old note", settledAt: "2026-12-20T12:00:00Z" });

  it("walks to the actual project header and retains identity after sorting", () => {
    const rows = buildSidebarRows([projectB, projectA], [alpha, beta], [], "all", "", {}, "tree").rows;
    expect(parentIndex(rows, 3)).toBe(2);
    expect(parentIndex(rows, 2)).toBe(-1);
    expect(sidebarKey(rows[3])).toBe("thread:a");
    expect(sidebarKey(rows[2])).toBe("project:proj-a");
  });

  it("numbers only visible rows in tree order, skipping collapsed projects", () => {
    const result = buildSidebarRows([projectB, projectA], [alpha, beta], [], "all", "", { "proj-a": true }, "tree");
    expect(result.indexedThreads).toEqual([beta]);
    expect(result.rows[1]).toMatchObject({ kind: "thread", quickIndex: 1, thread: beta });
    expect(buildSidebarRows([projectB, projectA], [alpha, beta], [], "all", "", {}, "tree").indexedThreads).toEqual([beta, alpha]);
  });

  it("reveals search results in closed shelves and collapsed projects", () => {
    for (const view of ["activity", "tree"] as const) {
      const result = buildSidebarRows([projectA], [alpha, settled], [], "all", "note", { "proj-a": true }, view);
      expect(result.indexedThreads).toEqual([settled]);
    }
  });

  it("puts running results first and shows no empty shelf when none match", () => {
    const running = makeThread({ id: "work", title: "Work", status: "running" });
    const result = buildSidebarRows([projectA], [alpha, running], [], "running", "", {}, "activity", false);
    expect(result.rows[0]).toMatchObject({ kind: "thread", thread: running, quickIndex: 1 });
    expect(buildSidebarRows([projectA], [alpha], [], "running", "", {}).rows).toEqual([]);
  });
});

it("groups repositories while retaining the selected thread's real checkout", () => {
  const repo = { canonicalKey: "repo", rootPath: "/repo" };
  const projects = [
    { ...projectA, workspaceRoot: "/repo", repositoryIdentity: repo },
    { ...projectA, id: "b", workspaceRoot: "/repo/api", repositoryIdentity: repo },
    { ...projectA, id: "c", workspaceRoot: "/clone", repositoryIdentity: { ...repo, rootPath: "/clone" } },
  ];
  const thread = makeThread({id:"t", title:"Work", projectId:"b"});
  function rows(mode:"repository"|"repository_path"|"separate") {
    return buildSidebarRows(projects,[thread],[],"all","",{},"tree",true,false,{sidebarProjectGroupingMode:mode}).rows;
  }
  expect(rows("repository").filter(r=>r.kind==="project")).toHaveLength(1);
  expect(rows("repository").find(r=>r.kind==="thread")?.project?.id).toBe("b");
  expect(rows("repository_path").filter(r=>r.kind==="project")).toHaveLength(2);
  expect(rows("separate").filter(r=>r.kind==="project")).toHaveLength(3);
  const separate = buildSidebarRows(projects,[thread],[],"all","",{},"tree",true,false,{
    sidebarProjectGroupingOverrides:{"dev:/repo/api":"separate"},
  },"dev");
  expect(separate.rows.filter(r=>r.kind==="project")).toHaveLength(2);
});

describe("Thread groups (Labs → Thread groups)", () => {
  const groupA = {
    id: "grp-auth",
    name: "Auth Refactor",
    icon: { kind: "lucide" as const, name: "shield", color: "violet" as const },
  };
  const t1 = makeThread({ id: "t1", title: "Latest grouped", updatedAt: "2026-12-20T12:00:00Z", group: groupA });
  const t2 = makeThread({ id: "t2", title: "Solo middle", updatedAt: "2026-12-20T11:00:00Z" });
  const t3 = makeThread({ id: "t3", title: "Older grouped", updatedAt: "2026-12-20T10:00:00Z", group: groupA });

  it("walks from a grouped thread to its group then shelf without adopting adjacent siblings", () => {
    const rows = buildSidebarRows([projectA], [t1, t2, t3].map(t => ({ ...t, settledAt: t.updatedAt })),
      [], "all", "", {}, "activity", true, true, {}, undefined, true).rows;
    expect(rows.map(r => r.kind)).toEqual(["shelf", "group", "thread", "thread", "thread"]);
    expect(parentIndex(rows, 2)).toBe(1);
    expect(parentIndex(rows, 1)).toBe(0);
    expect(parentIndex(rows, 4)).toBe(0);
    expect(parentIndex(rows, 0)).toBe(-1);
  });

  it("keeps threads flat when threadGroupsEnabled is false", () => {
    const res = buildSidebarRows([projectA], [t1, t2, t3], [], "all", "", {}, "activity", true, false, {}, undefined, false);
    expect(res.rows.some((r) => r.kind === "group")).toBe(false);
    expect(res.indexedThreads.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
  });

  it("clusters grouped threads under their group header positioned at the newest member", () => {
    const res = buildSidebarRows([projectA], [t1, t2, t3], [], "all", "", {}, "activity", true, false, {}, undefined, true);
    expect(
      res.rows.map((r) =>
        r.kind === "group"
          ? `group:${r.group.id}:${r.count}:${r.collapsed}`
          : r.kind === "thread"
            ? `thread:${r.thread.id}:${r.isLastInGroup ? "last" : "mid"}`
            : r.kind,
      ),
    ).toEqual([
      "group:grp-auth:2:false",
      "thread:t1:mid",
      "thread:t3:last",
      "thread:t2:mid",
    ]);
    expect(res.indexedThreads.map((t) => t.id)).toEqual(["t1", "t3", "t2"]);
  });

  it("collapses a group while keeping the currently active thread visible", () => {
    const res = buildSidebarRows(
      [projectA],
      [t1, t2, t3],
      [],
      "all",
      "",
      {},
      "activity",
      true,
      false,
      {},
      undefined,
      true,
      { "active:grp-auth": true },
      "t3",
    );
    expect(
      res.rows.map((r) =>
        r.kind === "group"
          ? `group:${r.group.id}:${r.collapsed}:${r.hasVisibleMembers}`
          : r.kind === "thread"
            ? `thread:${r.thread.id}:${r.quickIndex}:${r.isLastInGroup ? "last" : "mid"}`
            : r.kind,
      ),
    ).toEqual([
      "group:grp-auth:true:true",
      "thread:t3:1:last",
      "thread:t2:2:mid",
    ]);
    expect(res.indexedThreads.map((t) => t.id)).toEqual(["t3", "t2"]);
  });

  it("respects manual activeOrderKey and pinOrderKey ordering", () => {
    const p1 = makeThread({ id: "p1", title: "Pin 1", pinnedAt: "2026-12-20T12:00:00Z", pinOrderKey: "t" });
    const p2 = makeThread({ id: "p2", title: "Pin 2", pinnedAt: "2026-12-20T09:00:00Z", pinOrderKey: "g" });
    const aNew = makeThread({ id: "a-new", title: "Newer", updatedAt: "2026-12-20T12:00:00Z" });
    const aOldDraggedTop = makeThread({
      id: "a-old",
      title: "Older dragged to top",
      updatedAt: "2026-12-20T08:00:00Z",
      activeOrderKey: "0aaaaaaaaaan",
    });

    const res = buildSidebarRows([projectA], [p1, p2, aNew, aOldDraggedTop], [], "all", "", {}, "activity");
    expect(res.indexedThreads.map((t) => t.id)).toEqual(["p2", "p1", "a-old", "a-new"]);
  });
});
