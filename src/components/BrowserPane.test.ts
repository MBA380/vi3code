import { describe, expect, it } from "vitest";
import { mergeBrowserQuickLinks } from "./BrowserPane";
import type { ThreadServer } from "../protocol/threadDetails";

describe("mergeBrowserQuickLinks", () => {
  it("falls back to default dev-server ports when no live servers exist", () => {
    const items = mergeBrowserQuickLinks([], "t-1");
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((item) => !item.live)).toBe(true);
    expect(items.map((item) => item.url)).toContain("http://127.0.0.1:5173");
  });

  it("prioritizes live servers for the current thread and deduplicates fallback ports", () => {
    const servers: ThreadServer[] = [
      {
        pid: 101,
        port: 3000,
        url: "http://localhost:3000",
        processName: "next",
        agent: { threadId: "t-other" },
      },
      {
        pid: 202,
        port: 5173,
        url: "http://localhost:5173",
        processName: "vite",
        terminal: { threadId: "t-1" },
      },
      {
        pid: 203,
        port: 5173,
        url: "http://127.0.0.1:5173",
        processName: "vite-dup",
      },
    ];
    const items = mergeBrowserQuickLinks(servers, "t-1");
    expect(items[0]).toMatchObject({
      url: "http://localhost:5173",
      pid: 202,
      live: true,
      currentThread: true,
    });
    expect(items[1]).toMatchObject({
      url: "http://localhost:3000",
      pid: 101,
      live: true,
      currentThread: false,
    });
    // Port 5173 and 3000 should not be duplicated by fallback links
    expect(items.filter((i) => i.url.includes(":5173"))).toHaveLength(1);
    expect(items.filter((i) => i.url.includes(":3000"))).toHaveLength(1);
  });
});
