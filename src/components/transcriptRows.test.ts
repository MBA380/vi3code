import { describe, expect, it } from "vitest";
import type { TurnItem } from "../protocol/types";
import {
  buildTranscriptRows,
  collectFoldableIds,
  formatMessageTimestamp,
  formatWorkDuration,
  isSecretRequestPending,
  isWorkLogItem,
} from "./transcriptRows";

describe("transcriptRows work-log grouping", () => {
  const baseItems: TurnItem[] = [
    {
      id: "u1",
      type: "user_message",
      ordinal: 1,
      status: "completed",
      text: "Check the build",
      updatedAt: "2026-12-20T19:00:00.000Z",
    },
    {
      id: "r1",
      type: "reasoning",
      ordinal: 2,
      status: "completed",
      text: "Let me check git log and dist/index.html",
      startedAt: "2026-12-20T19:00:01.000Z",
      completedAt: "2026-12-20T19:00:08.000Z",
      updatedAt: "2026-12-20T19:00:08.000Z",
    },
    {
      id: "c1",
      type: "command_execution",
      ordinal: 3,
      status: "completed",
      input: "git log -1 --oneline && ls -la dist/index.html",
      exitCode: 0,
      output: "e4cd10a feat: full T3 Code core parity",
      startedAt: "2026-12-20T19:00:08.000Z",
      completedAt: "2026-12-20T19:00:23.000Z",
      updatedAt: "2026-12-20T19:00:23.000Z",
    },
    {
      id: "a1",
      type: "assistant_message",
      ordinal: 4,
      status: "completed",
      text: "Yes, freshly built.",
      updatedAt: "2026-12-20T19:00:23.000Z",
    },
  ];

  it("collapses reasoning and CLI commands into a single 'Worked for Xs' row by default", () => {
    const rows = buildTranscriptRows(baseItems, {});
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ kind: "item", id: "u1", nested: false });
    expect(rows[1]).toMatchObject({
      kind: "workgroup",
      id: "workgroup:r1",
      expanded: false,
      group: {
        verb: "Worked",
        durationSec: 22,
        label: "Worked for 22s",
        isRunning: false,
      },
    });
    expect(rows[2]).toMatchObject({ kind: "item", id: "a1", nested: false });
  });

  it("reveals nested command and reasoning rows when the workgroup is expanded", () => {
    const rows = buildTranscriptRows(baseItems, { "workgroup:r1": true });
    expect(rows).toHaveLength(5);
    expect(rows[1]).toMatchObject({ kind: "workgroup", id: "workgroup:r1", expanded: true });
    expect(rows[2]).toMatchObject({ kind: "item", id: "r1", nested: true, parentGroupId: "workgroup:r1" });
    expect(rows[3]).toMatchObject({ kind: "item", id: "c1", nested: true, parentGroupId: "workgroup:r1" });
    expect(rows[4]).toMatchObject({ kind: "item", id: "a1", nested: false });
  });

  it("uses 'Thought' for reasoning-only groups and 'Continued' after an assistant message", () => {
    const items: TurnItem[] = [
      baseItems[0]!,
      baseItems[1]!,
      baseItems[3]!,
      {
        id: "c2",
        type: "command_execution",
        ordinal: 5,
        status: "completed",
        input: "pnpm test",
        startedAt: "2026-12-20T19:00:30.000Z",
        completedAt: "2026-12-20T19:00:40.000Z",
        updatedAt: "2026-12-20T19:00:40.000Z",
      },
    ];
    const rows = buildTranscriptRows(items, {});
    expect(rows[1]).toMatchObject({
      kind: "workgroup",
      group: { verb: "Thought", label: "Thought for 7s" },
    });
    expect(rows[3]).toMatchObject({
      kind: "workgroup",
      group: { verb: "Continued", label: "Continued for 10s" },
    });
  });

  it("keeps html_render charts, pending approvals, and user_input_requests standalone", () => {
    const chart: TurnItem = {
      id: "chart1",
      type: "dynamic_tool",
      ordinal: 2,
      status: "completed",
      toolName: "html_render",
      output: { htmlRender: { attachmentId: "att-1", title: "Latency", height: 240 } },
    };
    const waitingApproval: TurnItem = {
      id: "app1",
      type: "approval_request",
      ordinal: 3,
      status: "waiting",
      requestId: "req-1",
    };
    const doneApproval: TurnItem = {
      id: "app2",
      type: "approval_request",
      ordinal: 4,
      status: "completed",
      requestId: "req-2",
    };
    const plainTool: TurnItem = {
      id: "tool1",
      type: "dynamic_tool",
      ordinal: 5,
      status: "completed",
      toolName: "read_file",
      output: { ok: true },
    };

    expect(isWorkLogItem(chart)).toBe(false);
    expect(isWorkLogItem(waitingApproval)).toBe(false);
    expect(isWorkLogItem(doneApproval)).toBe(true);
    expect(isWorkLogItem(plainTool)).toBe(true);
  });

  it("formats durations cleanly and collects workgroup + child IDs for zR/zM", () => {
    expect(formatWorkDuration(22)).toBe("22s");
    expect(formatWorkDuration(75)).toBe("1m 15s");
    expect(formatWorkDuration(120)).toBe("2m");
    expect(formatWorkDuration(3720)).toBe("1h 2m");
    expect(collectFoldableIds(baseItems)).toEqual(["u1", "workgroup:r1", "r1", "c1", "a1"]);
  });
});

describe("live work and runtime requests", () => {
  const base = { ordinal: 1, status: "completed" };

  it("shows only recent reasoning and the latest activity while collapsed and running", () => {
    const items: TurnItem[] = [
      { ...base, id: "r", type: "reasoning", text: "Checking\n tests" },
      { ...base, id: "t", type: "file_search", status: "running", pattern: "test" },
      { ...base, id: "c", type: "command_execution", status: "running", input: "pnpm test" },
    ];
    expect(buildTranscriptRows(items, {})[0]).toMatchObject({
      group: { livePreviews: [
        { kind: "reasoning", text: "Checking tests" },
        { kind: "command", text: "Running pnpm test" },
      ] },
    });
    expect(buildTranscriptRows(items, { "workgroup:r": true })[0]).toMatchObject({
      group: { livePreviews: [] },
    });
    expect(buildTranscriptRows(items.map(item => ({ ...item, status: "completed" })), {})[0])
      .toMatchObject({ group: { isRunning: false, livePreviews: [] } });
  });

  it("keeps pending feedback visible and folds interrupt events, notifications and resolved feedback", () => {
    const items: TurnItem[] = [
      { ...base, id: "a", type: "feedback_request", status: "waiting" },
      { ...base, id: "b", type: "feedback_request" },
      { ...base, id: "c", type: "run_interrupt_request" },
      { ...base, id: "d", type: "run_interrupt_result" },
      { ...base, id: "e", type: "notification" },
    ];
    expect(buildTranscriptRows(items, {})).toMatchObject([
      { kind: "item", id: "a" },
      { kind: "workgroup", group: { items: items.slice(1) } },
    ]);
  });

  it("uses runtime request state even when item status lags", () => {
    const items: TurnItem[] = [
      { ...base, id: "a", type: "approval_request", requestId: "1" },
      { ...base, id: "b", type: "user_input_request", requestId: "2", questions: [], status: "running" },
    ];
    expect(buildTranscriptRows(items, {}, 0, new Set(["1"]))).toMatchObject([
      { kind: "item" }, { kind: "workgroup", group: { isRunning: false } },
    ]);
    expect(buildTranscriptRows(items, {}).map(row => row.kind)).toEqual(["workgroup", "item"]);
  });

  it("hides lone trailing checkpoint workgroups and attaches checkpoint metadata to the preceding assistant reply", () => {
    const cp: TurnItem = {
      id: "cp-1",
      type: "checkpoint",
      ordinal: 5,
      status: "completed",
      checkpointId: "chk-1",
      scopeId: "scope-1",
    };
    const items: TurnItem[] = [
      { id: "u1", type: "user_message", ordinal: 1, status: "completed", text: "Hi" },
      { id: "a1", type: "assistant_message", ordinal: 2, status: "completed", text: "Done." },
      cp,
    ];
    const rows = buildTranscriptRows(items, {});
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ kind: "item", id: "a1", checkpoint: cp });
    expect(collectFoldableIds(items)).toEqual(["u1", "a1"]);
  });

  it("formats timestamps as time today, 'yesterday at <time>', and '<date> <time>' on earlier days", () => {
    const now = new Date(2026, 11, 21, 14, 58, 0).getTime();
    const today = new Date(2026, 11, 21, 9, 15, 0).getTime();
    const yesterday = new Date(2026, 11, 20, 16, 22, 0).getTime();
    const earlierThisYear = new Date(2026, 11, 13, 22, 35, 0).getTime();
    const lastYear = new Date(2025, 11, 13, 22, 35, 0).getTime();

    const todayStr = formatMessageTimestamp(today, now, "12-hour")!;
    expect(todayStr).toMatch(/9:15/);
    expect(todayStr).not.toContain("yesterday");

    const yestStr = formatMessageTimestamp(yesterday, now, "12-hour")!;
    expect(yestStr).toMatch(/^yesterday at .*4:22/);

    const earlierStr = formatMessageTimestamp(earlierThisYear, now, "12-hour")!;
    expect(earlierStr).toMatch(/12.*13.*10:35|13.*12.*10:35/);
    expect(earlierStr).not.toContain("2026");

    const lastYearStr = formatMessageTimestamp(lastYear, now, "24-hour")!;
    expect(lastYearStr).toContain("2025");
    expect(lastYearStr).toContain("22:35");
  });

  it("renders live Working for Xs + reasoning summary + Thinking tail while activeRun is running", () => {
    const startIso = "2026-12-21T11:00:00.000Z";
    const nowMs = Date.parse("2026-12-21T11:00:28.000Z");

    // 1) Immediately after sending a prompt (before any turn items arrive)
    const justSent: TurnItem[] = [
      { id: "u1", type: "user_message", ordinal: 1, status: "completed", text: "Explain voice", updatedAt: startIso },
    ];
    const rowsEarly = buildTranscriptRows(justSent, {}, nowMs, undefined, "locale", {
      running: true,
      startedAt: startIso,
    });
    expect(rowsEarly).toHaveLength(2);
    expect(rowsEarly[1]).toMatchObject({
      kind: "workgroup",
      group: {
        isRunning: true,
        label: "Working for 28s",
        livePreviews: [{ kind: "thinking", text: "Thinking" }],
      },
    });

    // 2) After a completed reasoning summary while model is still thinking
    const withThought: TurnItem[] = [
      ...justSent,
      {
        id: "r1",
        type: "reasoning",
        ordinal: 2,
        status: "completed",
        text: "Audio transcription routes directly to the core backend endpoints.",
        startedAt: startIso,
        completedAt: "2026-12-21T11:00:12.000Z",
      },
    ];
    const rowsThinking = buildTranscriptRows(withThought, {}, nowMs, undefined, "locale", {
      running: true,
      startedAt: startIso,
    });
    expect(rowsThinking[1]).toMatchObject({
      kind: "workgroup",
      group: {
        isRunning: true,
        label: "Working for 28s",
        livePreviews: [
          { kind: "reasoning", text: "Audio transcription routes directly to the core backend endpoints." },
          { kind: "thinking", text: "Thinking" },
        ],
      },
    });
  });

  it("shares secret_request pending-state logic across transcriptRows and TurnItemCard (BUG-T03)", () => {
    expect(isSecretRequestPending({ status: "waiting", secretStatus: "saved" })).toBe(true);
    expect(isSecretRequestPending({ status: "running", secretStatus: "saved" })).toBe(true);
    expect(isSecretRequestPending({ status: "completed", secretStatus: "pending" })).toBe(true);
    expect(isSecretRequestPending({ status: "completed", secretStatus: "waiting" })).toBe(true);
    expect(isSecretRequestPending({ status: "completed", secretStatus: "saved" })).toBe(false);
    expect(isSecretRequestPending({ status: "completed", secretStatus: "declined" })).toBe(false);

    const runningSecret: TurnItem = {
      id: "sec-1",
      type: "secret_request",
      ordinal: 1,
      status: "running",
      label: "API Key",
      reason: "Needed for deploy",
      secretStatus: "waiting",
    };
    expect(isWorkLogItem(runningSecret)).toBe(false);
  });

  it("mirrors pending user_input_request skipping in collectFoldableIds (BUG-T04)", () => {
    const items: TurnItem[] = [
      { id: "u1", type: "user_message", ordinal: 1, status: "completed", text: "Start" },
      { id: "r1", type: "reasoning", ordinal: 2, status: "completed", text: "Thinking" },
      {
        id: "q1",
        type: "user_input_request",
        ordinal: 3,
        status: "waiting",
        requestId: "req-q1",
        questions: [],
      },
      { id: "c1", type: "command_execution", ordinal: 4, status: "completed", input: "echo hi" },
    ];
    const pending = new Set(["req-q1"]);
    const rows = buildTranscriptRows(items, {}, 0, pending);
    expect(rows.map((r) => r.id)).toEqual(["u1", "workgroup:r1", "workgroup:c1"]);
    expect(collectFoldableIds(items, pending)).toEqual([
      "u1",
      "workgroup:r1",
      "r1",
      "workgroup:c1",
      "c1",
    ]);

    // Without pendingRequestIds, q1 stands alone and is also included in foldable IDs.
    expect(collectFoldableIds(items)).toEqual(["u1", "workgroup:r1", "r1", "q1", "workgroup:c1", "c1"]);
  });

  it("excludes all six interactive request kinds from hasRunningItem (BUG-T16)", () => {
    const items: TurnItem[] = [
      { id: "a1", type: "approval_request", ordinal: 1, status: "running", requestId: "r-a" },
      { id: "u1", type: "user_input_request", ordinal: 2, status: "running", requestId: "r-u", questions: [] },
      { id: "f1", type: "feedback_request", ordinal: 3, status: "running" },
      { id: "s1", type: "secret_request", ordinal: 4, status: "running", label: "Key", reason: "", secretStatus: "saved" },
      { id: "l1", type: "link_request", ordinal: 5, status: "running", reason: "", linkStatus: "approved" },
      { id: "h1", type: "handoff_request", ordinal: 6, status: "running", label: "Handoff", handoffStatus: "done" },
    ];
    // Mark all resolved via empty pendingRequestIds set for approval/user_input,
    // and ensure secret/link/handoff/feedback with resolved sub-status fold via pending set or status check.
    const rows = buildTranscriptRows(
      items.map((it) =>
        it.type === "feedback_request" ||
        it.type === "secret_request" ||
        it.type === "link_request" ||
        it.type === "handoff_request"
          ? { ...it, status: "completed" }
          : it,
      ),
      {},
      0,
      new Set(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "workgroup", group: { isRunning: false } });

    // Also test stale status === "running" directly on grouped items inside buildTranscriptRows:
    // approval_request and user_input_request are grouped when pendingRequestIds is a Set not containing them.
    const staleRunning: TurnItem[] = [
      { id: "a2", type: "approval_request", ordinal: 1, status: "running", requestId: "r-a2" },
      { id: "u2", type: "user_input_request", ordinal: 2, status: "running", requestId: "r-u2", questions: [] },
    ];
    expect(buildTranscriptRows(staleRunning, {}, 0, new Set())[0]).toMatchObject({
      kind: "workgroup",
      group: { isRunning: false },
    });
  });

  it("attaches trailing checkpoints to proposed_plan and error rows, or emits a standalone fallback row (BUG-T17)", () => {
    const cp: TurnItem = {
      id: "cp-1",
      type: "checkpoint",
      ordinal: 3,
      status: "completed",
      checkpointId: "chk-1",
      scopeId: "scope-1",
    };

    const afterPlan: TurnItem[] = [
      { id: "p1", type: "proposed_plan", ordinal: 1, status: "completed", markdown: "Plan" },
      cp,
    ];
    expect(buildTranscriptRows(afterPlan, {})).toMatchObject([
      { kind: "item", id: "p1", checkpoint: cp },
    ]);
    expect(collectFoldableIds(afterPlan)).toEqual(["p1"]);

    const afterError: TurnItem[] = [
      { id: "e1", type: "error", ordinal: 1, status: "failed", failure: { message: "Boom" } },
      cp,
    ];
    expect(buildTranscriptRows(afterError, {})).toMatchObject([
      { kind: "item", id: "e1", checkpoint: cp },
    ]);
    expect(collectFoldableIds(afterError)).toEqual(["e1"]);

    const standalone: TurnItem[] = [
      { id: "u1", type: "user_message", ordinal: 1, status: "completed", text: "Hi" },
      cp,
    ];
    expect(buildTranscriptRows(standalone, {})).toMatchObject([
      { kind: "item", id: "u1" },
      { kind: "item", id: "cp-1", item: cp, nested: false },
    ]);
    expect(collectFoldableIds(standalone)).toEqual(["u1", "cp-1"]);
  });
});
