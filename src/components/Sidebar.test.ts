import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parentIndex, sidebarKey } from "../vim/navigation";
import { describe, expect, it } from "vitest";
import type { ProjectShell, ThreadShell } from "../protocol/types";
import { normalizeSidebarRowLayout } from "../state/sidebarRowLayout";
import {
  buildSidebarRows,
  hasUnseenCompletion,
  isListedSidebarThread,
  resolveSidebarThreadRowStatus,
} from "./Sidebar";
import { SidebarRowLayoutModal } from "./SidebarRowLayoutModal";
import { SidebarThreadRowContent, type SidebarThreadRowData } from "./SidebarThreadRowContent";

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

describe("SidebarThreadRowContent & SidebarRowLayoutModal", () => {
  const sampleData: SidebarThreadRowData = {
    title: "Add customizable sidebar thread rows",
    projectTitle: "vi3code",
    pinned: true,
    environmentLabel: "archmba",
    branch: "feat/sidebar-thread-rows",
    worktreePath: "/home/mba/.t3/worktrees/vi3code/feat-sidebar",
    runningTerminals: 2,
    runningSubagents: 1,
    pullRequest: { number: 3564, title: "feat: sidebar rows", state: "open" },
    issues: [
      { displayKey: "VI-42", title: "Customizable rows" },
      { displayKey: "VI-43", title: "Worktree icon" },
    ],
    provider: { id: "antigravity", driverKind: "antigravity", label: "Antigravity" },
    status: { kind: "working", elapsed: "4m" },
    ageText: "4m",
  };

  it("renders branch/worktree icon-only vs icon-and-name, PR, issues, terminals, subagents, and provider", () => {
    const compactLayout = normalizeSidebarRowLayout({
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
    });

    const compactHtml = renderToStaticMarkup(
      React.createElement(SidebarThreadRowContent, { layout: compactLayout, data: sampleData }),
    );
    expect(compactHtml).toContain('data-row-item="branch"');
    expect(compactHtml).toContain('data-row-form="compact"');
    expect(compactHtml).toContain('data-branch-kind="worktree"');
    expect(compactHtml).not.toContain(">feat/sidebar-thread-rows<");
    expect(compactHtml).toContain("archmba");
    expect(compactHtml).toContain("3564");
    expect(compactHtml).toContain("+2");
    expect(compactHtml).toContain('data-row-item="terminals"');
    expect(compactHtml).toContain('data-row-item="subagents"');
    expect(compactHtml).toContain('data-row-item="agents"');
    expect(compactHtml).toContain("Working 4m");

    const wideBranchLayout = normalizeSidebarRowLayout({
      ...compactLayout,
      top: ["projectIcon", "projectName", "spacer", "time"],
      middle: ["title:wrap"],
      bottom: ["environment:compact", "branch:wide", "spacer", "agents"],
      hidden: ["terminals", "subagents", "pullRequest", "issues"],
      keep: [],
    });

    const wideBranchHtml = renderToStaticMarkup(
      React.createElement(SidebarThreadRowContent, {
        layout: wideBranchLayout,
        data: { ...sampleData, worktreePath: null },
      }),
    );
    expect(wideBranchHtml).toContain('data-branch-kind="branch"');
    expect(wideBranchHtml).toContain('data-row-form="wide"');
    expect(wideBranchHtml).toContain("feat/sidebar-thread-rows");
    expect(wideBranchHtml).toContain('data-row-item="title" data-row-form="wrap"');
    expect(wideBranchHtml).toContain('data-row-item="environment" data-row-form="compact"');
    expect(wideBranchHtml).not.toContain(">archmba<");
  });

  it("renders waiting-on-subagents status badge with elapsed time", () => {
    const layout = normalizeSidebarRowLayout({
      top: ["projectIcon", "projectName", "spacer", "time"],
      middle: ["title:truncate"],
      bottom: ["subagents"],
      hidden: ["environment:wide", "branch:wide", "terminals", "pullRequest", "issues", "agents"],
      keep: [],
    });

    const html = renderToStaticMarkup(
      React.createElement(SidebarThreadRowContent, {
        layout,
        data: { ...sampleData, status: { kind: "waiting", elapsed: "2m" } },
      }),
    );
    expect(html).toContain('data-row-status="waiting"');
    expect(html).toContain("Waiting on subagents");
    expect(html).toContain("Waiting 2m");
    expect(html).toContain('data-row-item="subagents"');
  });

  it("keeps active status at the end of the top line when time is hidden", () => {
    const hiddenTimeLayout = normalizeSidebarRowLayout({
      top: ["projectIcon", "projectName"],
      middle: ["title:truncate"],
      bottom: ["environment:wide"],
      hidden: ["time", "branch:wide", "terminals", "subagents", "pullRequest", "issues", "agents"],
      keep: [],
    });

    const workingHtml = renderToStaticMarkup(
      React.createElement(SidebarThreadRowContent, { layout: hiddenTimeLayout, data: sampleData }),
    );
    expect(workingHtml).toContain('data-row-status-fallback="true"');
    expect(workingHtml).toContain("Working 4m");

    const waitingHtml = renderToStaticMarkup(
      React.createElement(SidebarThreadRowContent, {
        layout: hiddenTimeLayout,
        data: { ...sampleData, status: { kind: "waiting", elapsed: "3m" } },
      }),
    );
    expect(waitingHtml).toContain('data-row-status-fallback="true"');
    expect(waitingHtml).toContain('data-row-status="waiting"');
    expect(waitingHtml).toContain("Waiting 3m");

    const idleHtml = renderToStaticMarkup(
      React.createElement(SidebarThreadRowContent, {
        layout: hiddenTimeLayout,
        data: { ...sampleData, status: { kind: "idle" }, ageText: "3d" },
      }),
    );
    expect(idleHtml).not.toContain('data-row-status-fallback="true"');
    expect(idleHtml).not.toContain("3d");
  });

  it("folds empty lines when Fit each thread is active and preserves them for Same height", () => {
    const emptyBottomData: SidebarThreadRowData = {
      title: "Quick note",
      projectTitle: "No project",
      branch: null,
      worktreePath: null,
      status: { kind: "idle" },
      ageText: "1m",
    };

    const fitLayout = normalizeSidebarRowLayout({
      top: ["projectIcon", "projectName", "spacer", "time"],
      middle: ["title:truncate"],
      bottom: ["branch:wide", "pullRequest", "issues"],
      hidden: ["environment:wide", "terminals", "subagents", "agents"],
      keep: [],
    });
    const fitHtml = renderToStaticMarkup(
      React.createElement(SidebarThreadRowContent, { layout: fitLayout, data: emptyBottomData }),
    );
    expect(fitHtml).not.toContain('data-row-line="bottom"');

    const sameHeightLayout = normalizeSidebarRowLayout({
      top: ["projectIcon", "projectName", "spacer", "time"],
      middle: ["title:truncate"],
      bottom: ["branch:wide", "pullRequest", "issues"],
      hidden: ["environment:wide", "terminals", "subagents", "agents"],
      keep: ["middle", "bottom"],
    });
    const sameHtml = renderToStaticMarkup(
      React.createElement(SidebarThreadRowContent, {
        layout: sameHeightLayout,
        data: emptyBottomData,
      }),
    );
    expect(sameHtml).toContain('data-row-line="bottom" data-row-kept="true"');
  });

  it("renders the SidebarRowLayoutModal with preview controls, layout zones, and row height options", () => {
    const html = renderToStaticMarkup(
      React.createElement(SidebarRowLayoutModal, { hostname: "archmba" }),
    );
    expect(html).toContain("Sidebar thread rows");
    expect(html).toContain("One environment");
    expect(html).toContain("Multiple environments");
    expect(html).toContain("Randomize");
    expect(html).toContain('data-layout-zone="top"');
    expect(html).toContain('data-layout-zone="middle"');
    expect(html).toContain('data-layout-zone="bottom"');
    expect(html).toContain('data-layout-zone="hidden"');
    expect(html).toContain("Branch and worktree");
    expect(html).toContain("Fit each thread");
    expect(html).toContain("Same height");
    expect(html).toContain("Reset");
    expect(html).toContain("Done");
  });
});

describe("Sidebar 'Done' status badge (hasUnseenCompletion & resolveSidebarThreadRowStatus)", () => {
  const nowMs = Date.parse("2026-12-20T12:00:00.000Z");

  it("shows done for an unseen completed thread (newer completion or unvisited/markUnread)", () => {
    const newerCompletion = makeThread({
      id: "t-done-newer",
      title: "Finished task",
      status: "idle",
      latestRunCompletedAt: "2026-12-20T11:30:00.000Z",
      lastVisitedAt: "2026-12-20T11:00:00.000Z",
    });
    expect(hasUnseenCompletion(newerCompletion)).toBe(true);
    expect(resolveSidebarThreadRowStatus(newerCompletion, nowMs)).toEqual({ kind: "done" });

    const completedStatus = makeThread({
      id: "t-done-completed",
      title: "Completed status",
      status: "completed",
      latestRunCompletedAt: "2026-12-20T11:30:00.000Z",
      lastVisitedAt: "2026-12-20T11:00:00.000Z",
    });
    expect(hasUnseenCompletion(completedStatus)).toBe(true);
    expect(resolveSidebarThreadRowStatus(completedStatus, nowMs)).toEqual({ kind: "done" });

    const markUnread = makeThread({
      id: "t-done-unread",
      title: "Marked unread",
      status: "idle",
      latestRunCompletedAt: "2026-12-20T11:30:00.000Z",
      lastVisitedAt: null,
    });
    expect(hasUnseenCompletion(markUnread)).toBe(true);
    expect(resolveSidebarThreadRowStatus(markUnread, nowMs)).toEqual({ kind: "done" });
  });

  it("does not show done when visited at/after completion or when completedAt is missing/invalid", () => {
    const visitedSame = makeThread({
      id: "t-seen-same",
      title: "Seen exact",
      latestRunCompletedAt: "2026-12-20T11:00:00.000Z",
      lastVisitedAt: "2026-12-20T11:00:00Z",
    });
    const visitedAfter = makeThread({
      id: "t-seen-after",
      title: "Seen after",
      latestRunCompletedAt: "2026-12-20T11:00:00.000Z",
      lastVisitedAt: "2026-12-20T11:05:00.000Z",
    });
    const missingCompleted = makeThread({
      id: "t-no-completed",
      title: "No completion",
      latestRunCompletedAt: null,
      lastVisitedAt: null,
    });
    const invalidCompleted = makeThread({
      id: "t-bad-completed",
      title: "Invalid completion",
      latestRunCompletedAt: "not-a-timestamp",
      lastVisitedAt: null,
    });

    for (const thread of [visitedSame, visitedAfter, missingCompleted, invalidCompleted]) {
      expect(hasUnseenCompletion(thread)).toBe(false);
      expect(resolveSidebarThreadRowStatus(thread, nowMs)).toEqual({ kind: "idle" });
    }
  });

  it("does not show done for interrupted, cancelled, failed, or lastError threads", () => {
    const base = {
      latestRunCompletedAt: "2026-12-20T11:30:00.000Z",
      lastVisitedAt: "2026-12-20T11:00:00.000Z",
    };

    const interrupted = makeThread({ id: "t-int", title: "Interrupted", status: "interrupted", ...base });
    const cancelled = makeThread({ id: "t-can", title: "Cancelled", status: "cancelled", ...base });
    const failed = makeThread({ id: "t-fail", title: "Failed", status: "failed", ...base });
    const withError = makeThread({ id: "t-err", title: "Errored", status: "idle", lastError: "boom", ...base });

    expect(hasUnseenCompletion(interrupted)).toBe(false);
    expect(resolveSidebarThreadRowStatus(interrupted, nowMs)).toEqual({ kind: "idle" });
    expect(hasUnseenCompletion(cancelled)).toBe(false);
    expect(resolveSidebarThreadRowStatus(cancelled, nowMs)).toEqual({ kind: "idle" });
    expect(hasUnseenCompletion(failed)).toBe(false);
    expect(resolveSidebarThreadRowStatus(failed, nowMs)).toEqual({ kind: "failed" });
    expect(resolveSidebarThreadRowStatus(withError, nowMs)).toEqual({ kind: "failed" });
  });

  it("prioritizes working, waiting, approval/input/action, failed, and snoozed above done", () => {
    const unseenCompleted = {
      latestRunCompletedAt: "2026-12-20T11:30:00.000Z",
      lastVisitedAt: "2026-12-20T11:00:00.000Z",
    };
    const futureSnooze = "2026-12-20T14:00:00.000Z";

    expect(
      resolveSidebarThreadRowStatus(
        makeThread({
          id: "t-work",
          title: "Working",
          status: "running",
          snoozedUntil: futureSnooze,
          ...unseenCompleted,
        }),
        nowMs,
      ).kind,
    ).toBe("working");

    for (const status of ["starting", "preparing", "queued"] as const) {
      expect(
        resolveSidebarThreadRowStatus(
          makeThread({ id: `t-${status}`, title: status, status, ...unseenCompleted }),
          nowMs,
        ).kind,
      ).toBe("working");
    }

    expect(
      resolveSidebarThreadRowStatus(
        makeThread({
          id: "t-bg",
          title: "Waiting on children",
          status: "running",
          runningSubagentCount: 2,
          ...unseenCompleted,
        }),
        nowMs,
      ).kind,
    ).toBe("waiting");

    expect(
      resolveSidebarThreadRowStatus(
        makeThread({
          id: "t-approval",
          title: "Needs approval",
          status: "waiting",
          pendingRuntimeRequest: { id: "r1", kind: "approval" },
          lastError: "stale error",
          snoozedUntil: futureSnooze,
          ...unseenCompleted,
        }),
        nowMs,
      ),
    ).toEqual({ kind: "approval" });

    expect(
      resolveSidebarThreadRowStatus(
        makeThread({
          id: "t-input",
          title: "Needs input",
          status: "waiting",
          pendingRuntimeRequest: { id: "r2", kind: "user_input" },
          ...unseenCompleted,
        }),
        nowMs,
      ),
    ).toEqual({ kind: "input" });

    expect(
      resolveSidebarThreadRowStatus(
        makeThread({
          id: "t-wait",
          title: "Waiting",
          status: "waiting",
          ...unseenCompleted,
        }),
        nowMs,
      ),
    ).toEqual({ kind: "action" });

    expect(
      resolveSidebarThreadRowStatus(
        makeThread({
          id: "t-fail-snooze",
          title: "Failed while snoozed",
          status: "failed",
          snoozedUntil: futureSnooze,
          ...unseenCompleted,
        }),
        nowMs,
      ),
    ).toEqual({ kind: "failed" });

    expect(
      resolveSidebarThreadRowStatus(
        makeThread({
          id: "t-snoozed",
          title: "Snoozed done",
          status: "idle",
          snoozedUntil: futureSnooze,
          ...unseenCompleted,
        }),
        nowMs,
      ),
    ).toEqual({ kind: "snoozed", remaining: "2h" });
  });

  it("does not show done or failed for settled or archived threads", () => {
    const settled = makeThread({
      id: "t-settled",
      title: "Settled unseen",
      status: "idle",
      latestRunCompletedAt: "2026-12-20T11:30:00.000Z",
      lastVisitedAt: "2026-12-20T11:00:00.000Z",
      settledAt: "2026-12-20T11:45:00.000Z",
    });
    const archived = makeThread({
      id: "t-archived",
      title: "Archived unseen",
      status: "idle",
      latestRunCompletedAt: "2026-12-20T11:30:00.000Z",
      lastVisitedAt: "2026-12-20T11:00:00.000Z",
      archivedAt: "2026-12-20T11:45:00.000Z",
    });
    const settledFailed = makeThread({
      id: "t-settled-failed",
      title: "Settled failed",
      status: "failed",
      lastError: "boom",
      settledAt: "2026-12-20T11:45:00.000Z",
    });

    expect(hasUnseenCompletion(settled)).toBe(false);
    expect(resolveSidebarThreadRowStatus(settled, nowMs)).toEqual({ kind: "idle" });
    expect(hasUnseenCompletion(archived)).toBe(false);
    expect(resolveSidebarThreadRowStatus(archived, nowMs)).toEqual({ kind: "idle" });
    expect(resolveSidebarThreadRowStatus(settledFailed, nowMs)).toEqual({ kind: "idle" });
  });

  it("renders filled green check-circle Done badge and red Failed badge, and preserves Done when time is hidden", () => {
    const defaultLayout = normalizeSidebarRowLayout({
      top: ["projectIcon", "projectName", "spacer", "time"],
      middle: ["title:truncate"],
      bottom: [],
      hidden: ["environment:wide", "branch:wide", "terminals", "subagents", "pullRequest", "issues", "agents"],
      keep: [],
    });
    const doneHtml = renderToStaticMarkup(
      React.createElement(SidebarThreadRowContent, {
        layout: defaultLayout,
        data: { title: "Shipped", projectTitle: "vi3code", status: { kind: "done" }, ageText: "5m" },
      }),
    );
    expect(doneHtml).toContain('data-row-status="done"');
    expect(doneHtml).toContain("text-[var(--green)]");
    expect(doneHtml).toContain("font-medium");
    expect(doneHtml).toContain("<circle");
    expect(doneHtml).toContain("Done");
    expect(doneHtml).not.toContain("5m");

    const hiddenTimeLayout = normalizeSidebarRowLayout({
      top: ["projectIcon", "projectName"],
      middle: ["title:truncate"],
      bottom: [],
      hidden: ["time", "environment:wide", "branch:wide", "terminals", "subagents", "pullRequest", "issues", "agents"],
      keep: [],
    });
    const fallbackDoneHtml = renderToStaticMarkup(
      React.createElement(SidebarThreadRowContent, {
        layout: hiddenTimeLayout,
        data: { title: "Shipped", projectTitle: "vi3code", status: { kind: "done" }, ageText: "5m" },
      }),
    );
    expect(fallbackDoneHtml).toContain('data-row-status-fallback="true"');
    expect(fallbackDoneHtml).toContain('data-row-status="done"');

    const failedHtml = renderToStaticMarkup(
      React.createElement(SidebarThreadRowContent, {
        layout: defaultLayout,
        data: { title: "Broken", projectTitle: "vi3code", status: { kind: "failed" }, ageText: "5m" },
      }),
    );
    expect(failedHtml).toContain('data-row-status="failed"');
    expect(failedHtml).toContain("text-[var(--red)]");
    expect(failedHtml).toContain("Failed");
  });
});

describe("BUG-S05 snooze expiration using explicit nowMs", () => {
  it("moves a snoozed thread out of the Snoozed shelf once nowMs passes snoozedUntil", () => {
    const snoozedUntil = "2026-12-20T12:00:00.000Z";
    const beforeMs = Date.parse("2026-12-20T11:59:30.000Z");
    const afterMs = Date.parse("2026-12-20T12:00:30.000Z");
    const thread = makeThread({
      id: "t-snoozed",
      title: "Snoozed thread",
      snoozedUntil,
    });

    const before = buildSidebarRows(
      [projectA],
      [thread],
      [],
      "all",
      "",
      {},
      "activity",
      true,
      false,
      {},
      undefined,
      false,
      {},
      null,
      true,
      beforeMs,
    );
    expect(
      before.rows.map((r) => (r.kind === "shelf" ? `shelf:${r.shelf}` : r.kind === "thread" ? `${r.section}:${r.thread.id}` : r.kind)),
    ).toEqual(["shelf:snoozed", "snoozed:t-snoozed"]);

    const after = buildSidebarRows(
      [projectA],
      [thread],
      [],
      "all",
      "",
      {},
      "activity",
      true,
      false,
      {},
      undefined,
      false,
      {},
      null,
      true,
      afterMs,
    );
    expect(
      after.rows.map((r) => (r.kind === "shelf" ? `shelf:${r.shelf}` : r.kind === "thread" ? `${r.section}:${r.thread.id}` : r.kind)),
    ).toEqual(["active:t-snoozed"]);
  });
});
