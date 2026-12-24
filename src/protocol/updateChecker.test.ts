import { describe, expect, it, vi } from "vitest";
import {
  checkForUpdate,
  compareSemver,
  extractReleaseSummary,
  parseReleasePayload,
} from "./updateChecker";

describe("compareSemver", () => {
  it("compares standard semantic versions with or without v prefix", () => {
    expect(compareSemver("0.2.0", "0.1.0")).toBe(1);
    expect(compareSemver("v1.0.0", "0.9.9")).toBe(1);
    expect(compareSemver("0.1.0", "v0.1.0")).toBe(0);
    expect(compareSemver("0.1.0", "0.1.1")).toBe(-1);
  });

  it("ranks stable releases higher than matching prereleases", () => {
    expect(compareSemver("0.2.0", "0.2.0-beta.1")).toBe(1);
    expect(compareSemver("0.2.0-beta.1", "0.2.0")).toBe(-1);
    expect(compareSemver("0.2.0-beta.2", "0.2.0-beta.1")).toBe(1);
  });
});

describe("extractReleaseSummary", () => {
  it("skips headings like What's Changed and strips markdown formatting", () => {
    const body = `## What's Changed\n- **New:** Added [update notifications](https://example.com) with \`vi3code\`\n`;
    expect(extractReleaseSummary(body)).toBe("New: Added update notifications with vi3code");
  });
});

describe("parseReleasePayload", () => {
  it("detects when a newer GitHub release is available", () => {
    const result = parseReleasePayload(
      {
        tag_name: "v0.2.0",
        name: "vi3code v0.2.0",
        html_url: "https://github.com/MBA380/vi3code/releases/tag/v0.2.0",
        published_at: "2026-12-23T00:00:00Z",
        body: "## What's Changed\n- Faster rendering",
        draft: false,
        prerelease: false,
      },
      "0.1.0",
    );

    expect(result.status).toBe("available");
    if (result.status === "available") {
      expect(result.update.latestVersion).toBe("0.2.0");
      expect(result.update.tagName).toBe("v0.2.0");
      expect(result.update.notes).toBe("Faster rendering");
    }
  });

  it("reports up-to-date when current version matches or exceeds latest", () => {
    const result = parseReleasePayload(
      { tag_name: "v0.1.0", draft: false, prerelease: false },
      "0.1.0",
    );
    expect(result).toEqual({
      status: "up-to-date",
      currentVersion: "0.1.0",
      latestVersion: "0.1.0",
    });
  });

  it("ignores draft and prerelease entries", () => {
    expect(
      parseReleasePayload({ tag_name: "v0.9.0", draft: true }, "0.1.0").status,
    ).toBe("up-to-date");
    expect(
      parseReleasePayload({ tag_name: "v0.9.0-rc.1", prerelease: true }, "0.1.0").status,
    ).toBe("up-to-date");
  });
});

describe("checkForUpdate", () => {
  it("treats 404 (no releases published yet) as up-to-date", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
    const result = await checkForUpdate({
      force: true,
      currentVersion: "0.1.0",
      fetchImpl: fetchMock,
    });
    expect(result).toEqual({
      status: "up-to-date",
      currentVersion: "0.1.0",
      latestVersion: null,
    });
  });

  it("returns available update when GitHub API returns a newer release", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          tag_name: "v0.3.0",
          name: "vi3code v0.3.0",
          html_url: "https://github.com/MBA380/vi3code/releases/tag/v0.3.0",
          body: "- Update banner support",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const result = await checkForUpdate({
      force: true,
      currentVersion: "0.1.0",
      fetchImpl: fetchMock,
    });
    expect(result.status).toBe("available");
  });

  it("keys cached update checks by repo as well as currentVersion", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
    try {
      const fetchMock = vi.fn().mockImplementation(async (url: string) =>
        new Response(
          JSON.stringify({
            tag_name: url.includes("repo-a") ? "v0.2.0" : "v0.5.0",
            name: "release",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
      const a = await checkForUpdate({ currentVersion: "0.1.0", repo: "org/repo-a", fetchImpl: fetchMock, now: 1000 });
      expect(a.status === "available" && a.update.latestVersion).toBe("0.2.0");
      const aCached = await checkForUpdate({ currentVersion: "0.1.0", repo: "org/repo-a", fetchImpl: fetchMock, now: 2000 });
      expect(aCached.status === "available" && aCached.update.latestVersion).toBe("0.2.0");
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const b = await checkForUpdate({ currentVersion: "0.1.0", repo: "org/repo-b", fetchImpl: fetchMock, now: 2000 });
      expect(b.status === "available" && b.update.latestVersion).toBe("0.5.0");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("BUG-P30: expires cached result when system clock moves backward", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
    try {
      const fetchMock = vi.fn().mockImplementation(async () =>
        new Response(JSON.stringify({ tag_name: "v0.2.0" }), { status: 200 }),
      );
      await checkForUpdate({ currentVersion: "0.1.0", repo: "org/repo-a", fetchImpl: fetchMock, now: 10_000 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      // Clock rollback: now < checkedAt must bypass cache
      await checkForUpdate({ currentVersion: "0.1.0", repo: "org/repo-a", fetchImpl: fetchMock, now: 5_000 });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("BUG-P31: returns error for non-semver release tags and rejects empty prerelease identifiers", () => {
    const nightly = parseReleasePayload({ tag_name: "nightly" }, "0.1.0");
    expect(nightly.status).toBe("error");
    const emptyPre = parseReleasePayload({ tag_name: "1.0.0-alpha..1" }, "0.1.0");
    expect(emptyPre.status).toBe("error");
    expect(compareSemver("1.0.0-alpha..1", "1.0.0")).toBe(0);
  });

  it("BUG-P32: rejects invalid repository names before calling fetch", async () => {
    const fetchMock = vi.fn();
    const res = await checkForUpdate({
      repo: "invalid/repo/extra?x=1",
      force: true,
      fetchImpl: fetchMock,
    });
    expect(res.status).toBe("error");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
