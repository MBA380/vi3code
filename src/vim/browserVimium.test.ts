import { describe, expect, it } from "vitest";
import {
  VIMIUM_HINT_CHARS,
  VIMIUM_MSG_PREFIX,
  buildBrowserVimiumScript,
  generateHintLabels,
  parseBrowserVimiumMessage,
} from "./browserVimium";

describe("browserVimium", () => {
  it("generates unique, strictly prefix-free hint labels for any target count", () => {
    for (const count of [0, 1, 5, VIMIUM_HINT_CHARS.length, VIMIUM_HINT_CHARS.length + 1, 80, 250]) {
      const labels = generateHintLabels(count);
      expect(labels).toHaveLength(count);
      expect(new Set(labels).size).toBe(count);
      for (const label of labels) {
        expect(label.length).toBeGreaterThanOrEqual(1);
      }
      for (let i = 0; i < labels.length; i++) {
        for (let j = 0; j < labels.length; j++) {
          if (i !== j) {
            expect(labels[j]!.startsWith(labels[i]!)).toBe(false);
          }
        }
      }
    }
  });

  it("uses single-character labels when targets fit within the hint alphabet", () => {
    const labels = generateHintLabels(6, "asdfjk");
    expect(labels).toEqual(["a", "s", "d", "f", "j", "k"]);
  });

  it("parses valid host messages, enforces optional token, and ignores unrelated console output", () => {
    expect(parseBrowserVimiumMessage("normal page log")).toBeNull();
    expect(parseBrowserVimiumMessage(VIMIUM_MSG_PREFIX + "{invalid")).toBeNull();
    expect(parseBrowserVimiumMessage(VIMIUM_MSG_PREFIX + JSON.stringify({ type: "focusUrl" }))).toEqual({
      type: "focusUrl",
    });
    expect(
      parseBrowserVimiumMessage(VIMIUM_MSG_PREFIX + JSON.stringify({ type: "closeTab" }), "secret-1"),
    ).toBeNull();
    expect(
      parseBrowserVimiumMessage(
        VIMIUM_MSG_PREFIX + JSON.stringify({ type: "closeTab", token: "secret-1" }),
        "secret-1",
      ),
    ).toEqual({ type: "closeTab" });
    expect(
      parseBrowserVimiumMessage(
        VIMIUM_MSG_PREFIX + JSON.stringify({ type: "openTab", url: "https://example.com", background: true }),
      ),
    ).toEqual({
      type: "openTab",
      url: "https://example.com",
      background: true,
    });
    expect(parseBrowserVimiumMessage(VIMIUM_MSG_PREFIX + JSON.stringify({ type: "openTab" }))).toBeNull();
    expect(parseBrowserVimiumMessage(VIMIUM_MSG_PREFIX + JSON.stringify({ type: "unknown" }))).toBeNull();
  });

  it("builds a syntactically valid self-contained injection script", () => {
    const script = buildBrowserVimiumScript("tok-123");
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain("__vi3Vimium");
    expect(script).toContain("tok-123");
    expect(script).toContain(VIMIUM_MSG_PREFIX);
  });
});
