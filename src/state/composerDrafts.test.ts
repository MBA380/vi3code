import { describe, expect, it } from "vitest";
import { deriveThreadExecution, type PendingUserInputView } from "./store";
import {
  clearThreadDraftState,
  emptyDraft,
  questionFlow,
  readThreadDraft,
  reconcileQuestions,
  saveThreadDraft,
} from "./composerDrafts";
import type { ThreadShell, UserInputRequestTurnItem } from "../protocol/types";

const question = {
  id: "__proto__",
  question: "Where?",
  options: [{ label: "Here", value: " x " }, { label: "There" }],
};
const prompt: PendingUserInputView = {
  requestId: "r",
  createdAt: "",
  responseCapability: "live",
  dismissible: false,
  questions: [question, { id: "two", question: "Why?" }],
};
const file = { name: "example.png", mimeType: "image/png", dataUrl: "data:image/png;base64,YQ==" };
const request = { id: "r", kind: "user_input", status: "pending" };
describe("question lifecycle", () => {
  it("uses the latest raw item, even after the turn ends, and orders prompts by time", () => {
    const thread = { id: "t", status: "idle" } as ThreadShell;
    const item: UserInputRequestTurnItem = {
      id: "one",
      type: "user_input_request",
      ordinal: 1,
      status: "completed",
      requestId: "r",
      questions: [question],
    };
    const result = deriveThreadExecution(thread, {
      thread,
      items: [],
      rawTurnItems: [item, { ...item, requestId: "second" }, { ...item, questions: prompt.questions }],
      runtimeRequests: [
        { ...request, id: "second", createdAt: "2026-12-22T12:30:00Z" },
        { ...request, createdAt: "2026-12-22T12:00:00Z", responseCapability: { type: "message" } },
        { ...request, id: "missing" },
      ],
    });
    expect(result.pendingUserInputs).toMatchObject([
      { requestId: "r", dismissible: true, questions: prompt.questions },
      { requestId: "second", dismissible: false },
    ]);
  });
  it("waits for input, preserves progress across navigation, and never submits twice", () => {
    const read = () => questionFlow("progress", prompt)!;
    expect(read().canAdvance).toBe(false);
    read().select(" x ");
    read().move(1);
    reconcileQuestions("progress", undefined);
    expect(read().index).toBe(1);
    expect(read().answers).toBeNull();
    read().write({ ...emptyDraft, draft: " test " });
    expect(questionFlow("other", prompt)?.index).toBe(0);
    expect(read().answers).toEqual({ ["__proto__"]: " x ", two: "test" });
    const latest = read();
    expect(latest.begin()).toBe(true);
    expect(latest.begin()).toBe(false);
    expect(read().begin()).toBe(false);
    latest.retry();
    expect(read().canAdvance).toBe(true);
    reconcileQuestions("progress", [{ ...request, status: "resolved" }]);
    expect(read().index).toBe(0);
    expect(readThreadDraft("progress").draft).toBe("");
  });
  it.each(["expired", "cancelled"])("returns unfinished text and images exactly once after %s", (status) => {
    saveThreadDraft(status, { ...emptyDraft, draft: "ordinary message" });
    questionFlow(status, prompt)!.write({ ...emptyDraft, draft: "unfinished", attachments: [file] });
    reconcileQuestions(status, [request]);
    expect(readThreadDraft(status).draft).toBe("ordinary message");
    for (let i = 0; i < 2; i++) reconcileQuestions(status, [{ ...request, status }]);
    expect(readThreadDraft(status)).toMatchObject({
      draft: "ordinary message\n\nunfinished",
      attachments: [file],
    });
  });
  it("sets displaced text and images aside instead of sending them with a selection", () => {
    const read = () => questionFlow("files", prompt)!;
    read().write({ ...emptyDraft, draft: "notes", attachments: [file] });
    expect(read().files).toEqual({ ["__proto__"]: [file] });
    read().select("There");
    expect(read().files).toEqual({});
    expect(readThreadDraft("files")).toMatchObject({ draft: "notes", attachments: [file] });
    expect(read().selected).toEqual(["There"]);
  });
  it("blocks expired capabilities, unfinished uploads and incomplete multi-selects", () => {
    expect(questionFlow("blocked", { ...prompt, responseCapability: "not_resumable" })?.begin()).toBe(false);
    const read = () =>
      questionFlow("multi", {
        ...prompt,
        questions: [{ ...question, multiSelect: true, minSelections: 2, required: true }],
      })!;
    read().select("There");
    expect(read().canAdvance).toBe(false);
    read().select(" x ");
    expect(read().canAdvance).toBe(true);
    read().write({ ...emptyDraft, attachments: [{ ...file, dataUrl: undefined }] });
    expect(read().canAdvance).toBe(false);
  });

  it("reads latest session state inside select and refuses selection while sending", () => {
    const flow = questionFlow("stale-select", prompt)!;
    flow.write({ ...emptyDraft, draft: "typed after flow created" });
    // Calling select on the earlier `flow` handle restores the latest typed text.
    expect(flow.select("There")).toBe(true);
    expect(readThreadDraft("stale-select").draft).toBe("typed after flow created");
    expect(questionFlow("stale-select", prompt)?.begin()).toBe(true);
    expect(flow.select(" x ")).toBe(false);
  });

  it("returns null for empty questions array (BUG-P40)", () => {
    expect(questionFlow("empty-q", { ...prompt, questions: [] })).toBeNull();
  });

  it("handles prototype-named question ids safely after editing (BUG-P41)", () => {
    const protoPrompt: PendingUserInputView = {
      ...prompt,
      requestId: "r-proto",
      questions: [
        { id: "toString", question: "Name?", options: [] },
        { id: "constructor", question: "Other?", options: [] },
      ],
    };
    const flow = questionFlow("proto-key", protoPrompt)!;
    flow.write({ ...emptyDraft, draft: "hello" });
    const after = questionFlow("proto-key", protoPrompt)!;
    // Editing "toString" must not populate "constructor" via prototype inheritance.
    expect(after.answers).toBeNull();
    expect(after.getDraft().draft).toBe("hello");
    after.move(1);
    const second = questionFlow("proto-key", protoPrompt)!;
    expect(second.getDraft().draft).toBe("");
    second.write({ ...emptyDraft, draft: "world" });
    expect(questionFlow("proto-key", protoPrompt)!.answers).toEqual({
      toString: "hello",
      constructor: "world",
    });
  });

  it("clears thread drafts and question sessions via clearThreadDraftState (IMP-P07)", () => {
    saveThreadDraft("env1::t1", { ...emptyDraft, draft: "hello t1" });
    saveThreadDraft("env1::t2", { ...emptyDraft, draft: "hello t2" });
    questionFlow("env1::t1", prompt)!.write({ ...emptyDraft, draft: "q t1" });
    clearThreadDraftState("t1");
    expect(readThreadDraft("env1::t1").draft).toBe("");
    expect(readThreadDraft("env1::t2").draft).toBe("hello t2");
    expect(questionFlow("env1::t1", prompt)!.getDraft().draft).toBe("");
    clearThreadDraftState();
    expect(readThreadDraft("env1::t2").draft).toBe("");
  });
});
