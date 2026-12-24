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
    expect(script).toContain('["j / k / h / l", "Scroll (supports count, e.g. 5j)"]');
    expect(script).toContain('["J / K / gT / gt", "Previous / next browser tab"]');
    expect(script).not.toContain('["h / l", "Previous / next browser tab"]');
    expect(script).not.toContain(".innerHTML");
  });

  it("scrolls horizontally on h/l, vertically on j/k, and switches tabs on J/K and gT/gt", () => {
    const listeners = new Map<string, (e: unknown) => void>();
    const scrolls: Array<{ left: number; top: number; behavior: string }> = [];
    const hostMessages: Array<ReturnType<typeof parseBrowserVimiumMessage>> = [];
    const token = "tok-nav";

    const fakeWindow: Record<string, unknown> = {
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener(type: string, fn: (e: unknown) => void) {
        listeners.set(type, fn);
      },
      removeEventListener(type: string) {
        listeners.delete(type);
      },
      getComputedStyle() {
        return { overflowX: "auto", overflowY: "auto" };
      },
      scrollBy(opts: { left: number; top: number; behavior: string }) {
        scrolls.push(opts);
      },
    };
    const fakeDocument = {
      activeElement: null,
      body: {},
      documentElement: {},
      scrollingElement: {},
      elementFromPoint() {
        return null;
      },
    };
    const fakeConsole = {
      debug(msg: string) {
        const parsed = parseBrowserVimiumMessage(msg, token);
        if (parsed) hostMessages.push(parsed);
      },
    };

    const script = buildBrowserVimiumScript(token);
    new Function("window", "document", "console", "setTimeout", "clearTimeout", script)(
      fakeWindow,
      fakeDocument,
      fakeConsole,
      () => 1,
      () => {},
    );

    const onKeyDown = listeners.get("keydown");
    expect(onKeyDown).toBeTypeOf("function");
    const press = (key: string) => {
      onKeyDown!({
        key,
        isComposing: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        preventDefault() {},
        stopImmediatePropagation() {},
      });
    };

    press("h");
    press("l");
    press("2");
    press("h");
    press("3");
    press("l");
    press("j");
    press("k");

    expect(scrolls).toEqual([
      { left: -64, top: 0, behavior: "smooth" },
      { left: 64, top: 0, behavior: "smooth" },
      { left: -128, top: 0, behavior: "smooth" },
      { left: 192, top: 0, behavior: "smooth" },
      { left: 0, top: 64, behavior: "smooth" },
      { left: 0, top: -64, behavior: "smooth" },
    ]);
    expect(hostMessages).toEqual([]);

    press("J");
    press("K");
    press("g");
    press("T");
    press("g");
    press("t");

    expect(hostMessages).toEqual([
      { type: "prevTab" },
      { type: "nextTab" },
      { type: "prevTab" },
      { type: "nextTab" },
    ]);
  });

  it("does not append digits to countBuf while a chord prefix is pending and queries empty contenteditable", () => {
    const listeners = new Map<string, (e: unknown) => void>();
    const scrolls: Array<{ left: number; top: number; behavior: string }> = [];
    const script = buildBrowserVimiumScript("tok-2");
    expect(script).toContain("[contenteditable='true'], [contenteditable='']");

    const fakeWindow: Record<string, unknown> = {
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener(type: string, fn: (e: unknown) => void) {
        listeners.set(type, fn);
      },
      removeEventListener(type: string) {
        listeners.delete(type);
      },
      getComputedStyle() {
        return { overflowX: "auto", overflowY: "auto" };
      },
      scrollBy(opts: { left: number; top: number; behavior: string }) {
        scrolls.push(opts);
      },
    };
    const fakeDocument = {
      activeElement: null,
      body: {},
      documentElement: {},
      scrollingElement: {},
      elementFromPoint() {
        return null;
      },
    };
    new Function("window", "document", "console", "setTimeout", "clearTimeout", script)(
      fakeWindow,
      fakeDocument,
      { debug() {} },
      () => 1,
      () => {},
    );
    const onKeyDown = listeners.get("keydown")!;
    const press = (key: string) =>
      onKeyDown({
        key,
        isComposing: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        preventDefault() {},
        stopImmediatePropagation() {},
      });

    // 2g3 should abort the g chord cleanly and not leave countBuf=23.
    press("2");
    press("g");
    press("3");
    press("j");
    expect(scrolls).toEqual([{ left: 0, top: 64, behavior: "smooth" }]);
  });
});
