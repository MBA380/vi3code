import { describe, expect, it } from "vitest";
import { extractTerminalLinks, trimTrailingPunctuation } from "./terminalLinks";

describe("trimTrailingPunctuation", () => {
  it("trims trailing sentence and bracket punctuation", () => {
    expect(trimTrailingPunctuation("https://example.com.")).toBe("https://example.com");
    expect(trimTrailingPunctuation("https://example.com,")).toBe("https://example.com");
    expect(trimTrailingPunctuation("https://example.com;")).toBe("https://example.com");
    expect(trimTrailingPunctuation("https://example.com:")).toBe("https://example.com");
    expect(trimTrailingPunctuation("https://example.com!")).toBe("https://example.com");
    expect(trimTrailingPunctuation("https://example.com?")).toBe("https://example.com");
    expect(trimTrailingPunctuation("https://example.com)")).toBe("https://example.com");
    expect(trimTrailingPunctuation("https://example.com]")).toBe("https://example.com");
    expect(trimTrailingPunctuation("https://example.com}")).toBe("https://example.com");
    expect(trimTrailingPunctuation("https://example.com).")).toBe("https://example.com");
  });

  it("preserves balanced parentheses inside URLs", () => {
    expect(trimTrailingPunctuation("https://en.wikipedia.org/wiki/Foo_(bar)")).toBe(
      "https://en.wikipedia.org/wiki/Foo_(bar)",
    );
    expect(trimTrailingPunctuation("https://en.wikipedia.org/wiki/Foo_(bar)).")).toBe(
      "https://en.wikipedia.org/wiki/Foo_(bar)",
    );
  });
});

describe("extractTerminalLinks", () => {
  it("returns empty array for empty or plain lines", () => {
    expect(extractTerminalLinks("")).toEqual([]);
    expect(extractTerminalLinks("hello world 12:34:56 ratio 1/2")).toEqual([]);
  });

  it("extracts http and https URLs with trailing punctuation trimmed", () => {
    const line = "Server ready at http://localhost:5173, docs: (https://example.com/guide?tab=1).";
    const links = extractTerminalLinks(line);
    expect(links).toEqual([
      {
        kind: "url",
        text: "http://localhost:5173",
        startIndex: line.indexOf("http://localhost:5173"),
        endIndex: line.indexOf("http://localhost:5173") + "http://localhost:5173".length,
        url: "http://localhost:5173",
      },
      {
        kind: "url",
        text: "https://example.com/guide?tab=1",
        startIndex: line.indexOf("https://example.com/guide?tab=1"),
        endIndex:
          line.indexOf("https://example.com/guide?tab=1") +
          "https://example.com/guide?tab=1".length,
        url: "https://example.com/guide?tab=1",
      },
    ]);
  });

  it("extracts file:// URLs with optional line and column", () => {
    const line = "Open file:///home/user/my%20app/src/index.ts:15:4 now.";
    const links = extractTerminalLinks(line);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      kind: "file",
      text: "file:///home/user/my%20app/src/index.ts:15:4",
      path: "/home/user/my app/src/index.ts",
      line: 15,
      column: 4,
    });
  });

  it("extracts relative paths with :line:col and resolves against cwd", () => {
    const line = "Error in src/App.tsx:42:10 and ./src/utils/math.ts:7";
    const links = extractTerminalLinks(line, "/repo/project/");
    expect(links).toEqual([
      {
        kind: "file",
        text: "src/App.tsx:42:10",
        startIndex: line.indexOf("src/App.tsx:42:10"),
        endIndex: line.indexOf("src/App.tsx:42:10") + "src/App.tsx:42:10".length,
        path: "/repo/project/src/App.tsx",
        line: 42,
        column: 10,
      },
      {
        kind: "file",
        text: "./src/utils/math.ts:7",
        startIndex: line.indexOf("./src/utils/math.ts:7"),
        endIndex: line.indexOf("./src/utils/math.ts:7") + "./src/utils/math.ts:7".length,
        path: "/repo/project/src/utils/math.ts",
        line: 7,
      },
    ]);
  });

  it("resolves parent-relative paths against cwd", () => {
    const line = "See ../shared/types.ts:9";
    const links = extractTerminalLinks(line, "/repo/apps/web");
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      kind: "file",
      path: "/repo/apps/shared/types.ts",
      line: 9,
    });
  });

  it("extracts absolute file paths with optional :line", () => {
    const line = "FAIL /abs/path/file.ts:12";
    const links = extractTerminalLinks(line, "/ignored");
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      kind: "file",
      text: "/abs/path/file.ts:12",
      path: "/abs/path/file.ts",
      line: 12,
    });
  });

  it("extracts bare filenames when accompanied by a line number", () => {
    const line = "at InspectorDrawer.tsx:108:5";
    const links = extractTerminalLinks(line, "/repo");
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      kind: "file",
      text: "InspectorDrawer.tsx:108:5",
      path: "/repo/InspectorDrawer.tsx",
      line: 108,
      column: 5,
    });
  });

  it("does not re-match path segments inside URLs", () => {
    const line = "Visit https://github.com/org/repo/blob/main/src/App.tsx:10";
    const links = extractTerminalLinks(line, "/repo");
    expect(links).toHaveLength(1);
    expect(links[0]?.kind).toBe("url");
    expect(links[0]?.text).toBe("https://github.com/org/repo/blob/main/src/App.tsx:10");
  });

  it("handles relative paths cleanly when cwd is omitted", () => {
    const line = "src/components/BrowserPane.tsx:33";
    const links = extractTerminalLinks(line);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      kind: "file",
      path: "src/components/BrowserPane.tsx",
      line: 33,
    });
  });
});
