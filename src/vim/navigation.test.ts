import { describe, expect, it } from "vitest";
import { buildTranscriptRows } from "../components/transcriptRows";
import type { TurnItem } from "../protocol/types";
import { indexDiff, inputDirection, moveRow, nextMatch, transcriptJump, viewportRow } from "./navigation";

describe("section motions", () => {
  const base = { status: "completed", updatedAt: "2026-12-22T00:00:00Z" } as const;
  const items: TurnItem[] = [
    { ...base, id: "u", ordinal: 1, type: "user_message", text: "edit" },
    { ...base, id: "f", ordinal: 2, type: "file_change", fileName: "file.ts" },
    { ...base, id: "a", ordinal: 3, type: "assistant_message", text: "done" },
    { ...base, id: "u2", ordinal: 4, type: "user_message", text: "next" },
  ];
  const rows = buildTranscriptRows(items, {});
  const jump = { type: "cursor.jumpSection", direction: 1 } as const;

  it("matches a collapsed change once and targets the file itself after expansion", () => {
    const change = { ...jump, kind: "hunk" } as const;
    expect(transcriptJump(rows, 0, 0, change)).toBe(1);
    const expanded = buildTranscriptRows(items, { "workgroup:f": true });
    expect(transcriptJump(expanded, 0, 0, change)).toBe(2);
    expect(transcriptJump(expanded, 0, 2, change)).toBe(2);
  });

  it("counts only prompts and searches backwards from the queue past the last message", () => {
    expect(transcriptJump(rows, 2, 4, { ...jump, kind: "prompt", direction: -1 })).toBe(3);
    expect(transcriptJump(rows, 2, 4, { ...jump, kind: "prompt", direction: -1, count: 2 })).toBe(0);
    expect(transcriptJump(rows, 2, 1, { ...jump, kind: "message" })).toBe(2);
    expect(transcriptJump(rows, 2, 1, { ...jump, kind: "prompt" })).toBe(3);
  });

  it("cycles within a queue and returns no target if empty", () => {
    expect(transcriptJump(rows, 2, 5, { ...jump, kind: "queue" })).toBe(4);
    expect(transcriptJump(rows, 2, 4, { ...jump, kind: "queue", direction: -1 })).toBe(5);
    expect(transcriptJump(rows, 0, 2, { ...jump, kind: "queue" })).toBe(-1);
  });

  it("skips headers and wraps counted motions in either direction", () => {
    expect(nextMatch([1, 3, 7], 1, -1, 2)).toBe(3);
    expect(nextMatch([1, 3, 7], 3, 1, 4)).toBe(7);
    expect(nextMatch([], 1, -1)).toBe(-1);
  });
});

describe("visible rows", () => {
  const el = {
    dataset: { scrollPane: "primary" },
    getBoundingClientRect: () => ({ top: 110, bottom: 410, height: 300 }),
    querySelector: (selector: string) => {
      const top = Number(selector.match(/\d+/)?.[0]) * 100 - 50;
      return { getBoundingClientRect: () => ({ top, bottom: top + 90 }) };
    },
  } as unknown as HTMLElement;
  it("includes partially visible rows", () => {
    expect(viewportRow(el, 10, "start")).toBe(1);
    expect(viewportRow(el, 10, "center")).toBe(3);
    expect(viewportRow(el, 10, "end")).toBe(4);
  });
  it("resumes from the visible edge when the old cursor has scrolled away", () => {
    expect(moveRow(el, 10, 9, 1)).toBe(1);
    expect(moveRow(el, 10, 0, -1)).toBe(4);
    expect(moveRow(el, 10, 0, 3)).toBe(3);
    expect(moveRow(el, 10, 2, 1)).toBe(3);
    expect(moveRow(null, 10, 9, 5)).toBe(9);
  });
});

it("leaves typing, paste and modified shortcuts alone in search fields", () => {
  const event = { key: "j", ctrlKey: false, shiftKey: false, metaKey: false, altKey: false };
  expect(inputDirection(event)).toBe(0);
  for (const [key, step] of [["j", 1], ["k", -1], ["n", 1], ["p", -1], ["v", 0]] as const) {
    expect(inputDirection({ ...event, key, ctrlKey: true })).toBe(step);
    expect(inputDirection({ ...event, key, ctrlKey: true, altKey: true })).toBe(0);
  }
});

it("maps diff hunks to the displayed file order including spaces in paths", () => {
  const diff = indexDiff([
    "diff --git a/a file b/a file", "@@ -1 +1 @@", " context", "@@ -10 +10 @@",
    "diff --git a/foo b/foo", "@@ -2 +2 @@",
  ], [{ path: "foo" }, { path: "a file" }]);
  expect(diff.hunks).toEqual([1, 3, 5]);
  expect([...diff.hunkFiles.values()]).toEqual([1, 1, 0]);
  expect(diff.fileStarts.get(0)).toBe(4);
  expect(diff.headers.get(0)).toBe(1);
});
