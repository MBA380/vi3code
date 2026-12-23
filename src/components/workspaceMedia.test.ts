import { describe, expect, it } from "vitest";
import { localMediaPath, mediaKind } from "./workspaceMedia";

describe("workspace media previews", () => {
  it.each([
    ["/repo/docs/demo/vi3code-demo.mp4", "/repo/docs/demo/vi3code-demo.mp4"],
    ["file:///repo/a%20clip.MP4#t=4", "file:///repo/a%20clip.MP4"],
    ["docs/demo/vi3code-showcase.mp4?download=1", "docs/demo/vi3code-showcase.mp4"],
  ])("routes %s to a video preview", (href, path) => {
    expect(localMediaPath(href)).toBe(path);
    expect(mediaKind(path)).toBe("video");
  });

  it.each(["https://example.com/a.mp4", "//example.com/a.mp4", "t3-thread://a.mp4",
    "/repo/src/main.ts:42", "/repo/a.mp4.txt", "#a.mp4"])("preserves regular navigation for %s", href => {
    expect(localMediaPath(href)).toBeNull();
  });

  it("recognizes other inline media and leaves text alone", () => {
    expect(mediaKind("demo.gif")).toBe("image");
    expect(mediaKind("test.wav")).toBe("audio");
    expect(mediaKind("README.md")).toBeNull();
  });
});
