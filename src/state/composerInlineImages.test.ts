import { describe, expect, it } from "vitest";
import {
  CONTEXT_ID_RE,
  extractRemainingImageContextIds,
  formatInlineImageRef,
  parseInlineContextUrl,
  parseInlineImageRefs,
  removeInlineImageRefsForId,
  splitTextWithInlineImageRefs,
  toImageContextId,
} from "./composerInlineImages";

describe("composerInlineImages", () => {
  it("sanitizes attachment IDs into valid upstream contextIds", () => {
    const uuid = "550E8400-E29B-41D4-A716-446655440000";
    expect(toImageContextId(uuid)).toBe("image_550e8400-e29b-41d4-a716-446655440000");
    expect(CONTEXT_ID_RE.test(toImageContextId(uuid))).toBe(true);

    const messy = "att:123/foo bar!!";
    expect(toImageContextId(messy)).toBe("image_att_123_foo_bar");
    expect(CONTEXT_ID_RE.test(toImageContextId(messy))).toBe(true);

    expect(toImageContextId("   ")).toBe("image_attachment");
    expect(toImageContextId("a".repeat(200)).length).toBe(128);
    expect(CONTEXT_ID_RE.test(toImageContextId("a".repeat(200)))).toBe(true);
  });

  it("formats inline image refs and strips bracket/newline characters from labels", () => {
    expect(formatInlineImageRef("image.png", "image_abc-1")).toBe(
      "[image.png](t3-context://v1/image/image_abc-1)",
    );
    expect(formatInlineImageRef("shot [final]\n2.png", "image_abc-2")).toBe(
      "[shot final 2.png](t3-context://v1/image/image_abc-2)",
    );
    expect(formatInlineImageRef("bad-id.png", "ABC 2!")).toBe(
      "[bad-id.png](t3-context://v1/image/image_abc_2)",
    );
    expect(formatInlineImageRef("", "image_empty")).toBe(
      "[image.png](t3-context://v1/image/image_empty)",
    );
  });

  it("parses image and file context references with exact character spans", () => {
    const text =
      "Check [shot.png](t3-context://v1/image/image_1) and [spec.pdf](t3-context://v1/file/file_2)!";
    const refs = parseInlineImageRefs(text);
    expect(refs).toHaveLength(2);
    expect(refs[0]).toEqual({
      start: 6,
      end: 47,
      label: "shot.png",
      contextId: "image_1",
      kind: "image",
      raw: "[shot.png](t3-context://v1/image/image_1)",
    });
    expect(text.slice(refs[0]!.start, refs[0]!.end)).toBe(refs[0]!.raw);
    expect(refs[1]).toMatchObject({
      label: "spec.pdf",
      contextId: "file_2",
      kind: "file",
    });
    expect(parseInlineContextUrl("t3-context://v1/image/image_1")).toEqual({
      kind: "image",
      contextId: "image_1",
    });
    expect(parseInlineContextUrl("https://example.com")).toBeNull();
  });

  it("removes all inline refs for a contextId without leaving double spaces", () => {
    const ref1 = formatInlineImageRef("one.png", "image_1");
    const ref2 = formatInlineImageRef("two.png", "image_2");

    expect(removeInlineImageRefsForId(`before ${ref1} after`, "image_1")).toBe("before after");
    expect(removeInlineImageRefsForId(`${ref1} after`, "image_1")).toBe("after");
    expect(removeInlineImageRefsForId(`before ${ref1}`, "image_1")).toBe("before");
    expect(removeInlineImageRefsForId(`${ref1} `, "image_1")).toBe("");
    expect(removeInlineImageRefsForId(`a ${ref1} ${ref2} b`, "image_1")).toBe(`a ${ref2} b`);
    expect(removeInlineImageRefsForId(`a ${ref1} ${ref1} b`, "image_1")).toBe("a b");
    expect(removeInlineImageRefsForId(`keep   spaces\n${ref1} next`, "image_1")).toBe(
      "keep   spaces\nnext",
    );
    expect(removeInlineImageRefsForId(`before ${ref1} after`, "image_missing")).toBe(
      `before ${ref1} after`,
    );
  });

  it("extracts remaining image contextIds and ignores file refs", () => {
    const text =
      "See [a.png](t3-context://v1/image/image_a), [b.png](t3-context://v1/image/image_b), [a.png](t3-context://v1/image/image_a), and [c.pdf](t3-context://v1/file/file_c)";
    expect(Array.from(extractRemainingImageContextIds(text))).toEqual(["image_a", "image_b"]);
  });

  it("splits text into plain text and inline image segments", () => {
    const ref = formatInlineImageRef("screen.png", "image_42");
    expect(splitTextWithInlineImageRefs("")).toEqual([]);
    expect(splitTextWithInlineImageRefs("plain text")).toEqual([
      { kind: "text", text: "plain text" },
    ]);
    expect(splitTextWithInlineImageRefs(`hello ${ref} world`)).toEqual([
      { kind: "text", text: "hello " },
      { kind: "image", label: "screen.png", contextId: "image_42", raw: ref },
      { kind: "text", text: " world" },
    ]);
  });
});
