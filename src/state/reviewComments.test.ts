import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_REVIEW_COMMENT_DIFF_CHARS,
  MAX_REVIEW_COMMENT_TEXT_CHARS,
  addComment,
  buildReviewCommentContext,
  buildReviewCommentRecords,
  clearAllComments,
  clearComments,
  getComments,
  removeComment,
  subscribe,
  updateComment,
} from "./reviewComments";

describe("reviewComments store", () => {
  beforeEach(() => {
    clearAllComments();
  });

  it("supports add, update, remove, clear, and subscriptions per thread", () => {
    const onChange = vi.fn();
    const unsub = subscribe(onChange);

    const added = addComment({
      threadId: "t1",
      filePath: "src/app.ts",
      startLine: 18,
      endLine: 12,
      side: "new",
      body: "Normalize line order",
      diffSnippet: "@@ -10,5 +10,5 @@\n-old\n+new",
      fenceLanguage: "ts",
    });

    expect(added.startLine).toBe(12);
    expect(added.endLine).toBe(18);
    expect(getComments("t1")).toHaveLength(1);
    expect(getComments("t2")).toHaveLength(0);
    expect(onChange).toHaveBeenCalledTimes(1);

    const updated = updateComment("t1", added.id, { body: "Updated comment", fenceLanguage: "  " });
    expect(updated?.body).toBe("Updated comment");
    expect("fenceLanguage" in updated!).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(2);

    expect(removeComment("t1", "missing")).toBe(false);
    expect(removeComment("t1", added.id)).toBe(true);
    expect(getComments("t1")).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(3);

    addComment({
      threadId: "t1",
      filePath: "a.ts",
      startLine: 1,
      endLine: 1,
      body: "one",
      diffSnippet: "+one",
    });
    addComment({
      threadId: "t2",
      filePath: "b.ts",
      startLine: 2,
      endLine: 2,
      body: "two",
      diffSnippet: "+two",
    });
    clearComments("t1");
    expect(getComments("t1")).toHaveLength(0);
    expect(getComments("t2")).toHaveLength(1);

    unsub();
    clearComments("t2");
    expect(onChange).toHaveBeenCalledTimes(6);
  });

  it("builds upstream ReviewCommentContextRecord omitting empty optional keys and capping lengths", () => {
    const longBody = "x".repeat(MAX_REVIEW_COMMENT_TEXT_CHARS + 500);
    const longDiff = "+".repeat(MAX_REVIEW_COMMENT_DIFF_CHARS + 500);

    const c1 = addComment({
      id: "rc-1",
      threadId: "t1",
      filePath: "src/components/App.tsx",
      startLine: 10,
      endLine: 10,
      side: "old",
      body: longBody,
      diffSnippet: longDiff,
    });
    const c2 = addComment({
      id: "rc-2",
      threadId: "t1",
      filePath: "src/state/store.ts",
      startLine: 42,
      endLine: 48,
      body: "Check null handling",
      diffSnippet: "-if (x)\n+if (x != null)",
      fenceLanguage: "ts",
    });

    const records = buildReviewCommentRecords([c1, c2]);
    expect(records).toHaveLength(2);

    expect(records[0]).toMatchObject({
      version: 1,
      contextId: "rc-1",
      kind: "review-comment",
      label: "App.tsx:L10 (old)",
      sectionId: "file:src/components/App.tsx",
      sectionTitle: "src/components/App.tsx",
      filePath: "src/components/App.tsx",
      startIndex: 10,
      endIndex: 10,
      rangeLabel: "L10 (old)",
    });
    expect("fenceLanguage" in records[0]!).toBe(false);
    expect(records[0]!.text).toHaveLength(MAX_REVIEW_COMMENT_TEXT_CHARS);
    expect(records[0]!.diff).toHaveLength(MAX_REVIEW_COMMENT_DIFF_CHARS);

    expect(records[1]).toMatchObject({
      version: 1,
      contextId: "rc-2",
      kind: "review-comment",
      label: "store.ts:L42-48",
      rangeLabel: "L42-48",
      fenceLanguage: "ts",
    });

    expect(buildReviewCommentContext([])).toBeUndefined();
    expect(buildReviewCommentContext([c2])).toEqual({
      version: 1,
      records: [records[1]],
    });
  });
});
