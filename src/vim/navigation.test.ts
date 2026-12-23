import { describe, expect, it } from "vitest";
import { buildTranscriptRows } from "../components/transcriptRows";
import type { TurnItem } from "../protocol/types";
import {
  indexDiff, inputDirection, moveRow, nextMatch, resolveCycleFocus, resolveHorizontalFocus,
  resolveVerticalEdgeHint, resolveVerticalFocus, transcriptJump, viewportRow, visiblePanes,
} from "./navigation";
import type { PaneId, PaneRegion } from "./types";

describe("spatial pane navigation", () => {
  const layouts: PaneId[][] = [
    ["primary"], ["sidebar", "primary"], ["primary", "secondary"], ["primary", "inspector"],
    ["sidebar", "primary", "secondary"], ["sidebar", "primary", "inspector"],
    ["primary", "secondary", "inspector"], ["sidebar", "primary", "secondary", "inspector"],
  ];
  for (const panes of layouts) {
    it("steps without wrapping and cycles both ways through " + panes.join(", "), () => {
      const layout = {
        sidebarOpen: panes.includes("sidebar"),
        hasSecondary: panes.includes("secondary"),
        inspectorOpen: panes.includes("inspector"),
      };
      expect(visiblePanes(layout)).toEqual(panes);
      panes.forEach((pane, i) => {
        const left = panes[i - 1];
        const right = panes[i + 1];
        expect(resolveHorizontalFocus(layout, pane, "left")).toEqual({
          nextPane: left ?? pane, moved: !!left,
          edgeHint: !left && !layout.sidebarOpen ? "Sidebar hidden · Space e" : null,
        });
        expect(resolveHorizontalFocus(layout, pane, "right")).toEqual({
          nextPane: right ?? pane, moved: !!right,
          edgeHint: !right && !layout.inspectorOpen ? "Inspector closed · gd / gf / gb / gt" : null,
        });
        expect(resolveCycleFocus(layout, pane, -1)).toBe(left ?? panes.at(-1));
        expect(resolveCycleFocus(layout, pane, 1)).toBe(right ?? panes[0]);
      });
    });
  }

  it("moves vertically within each pane and leaves transient editors", () => {
    const regions: PaneRegion[][] = [
      ["sidebar-list"], ["transcript", "composer"], ["diff-list", "diff-preview"],
      ["files-filter", "files-list", "files-preview"], ["browser-address", "browser-viewport"],
      ["terminal-sessions", "terminal"],
    ];
    for (const order of regions) {
      order.forEach((region, i) => {
        expect(resolveVerticalFocus(region, "up")).toBe(order[i - 1] ?? region);
        expect(resolveVerticalFocus(region, "down")).toBe(order[i + 1] ?? region);
      });
    }
    expect(resolveVerticalFocus("queue-editor", "up")).toBe("transcript");
    expect(resolveVerticalFocus("queue-editor", "down")).toBe("composer");
    expect(resolveVerticalFocus("find", "down")).toBe("transcript");
    expect(resolveVerticalEdgeHint("sidebar-list", "up")).toContain("Space e");
    expect(resolveVerticalEdgeHint("composer", "down")).toContain("Ctrl+k");
    expect(resolveVerticalEdgeHint("diff-preview", "down")).toContain("Ctrl+k");
  });
});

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
