import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("preferences", () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    vi.resetModules();
    storage.clear();
    vi.stubGlobal("window", {});
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storage.set(k, v);
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("re-reads localStorage before merging patches in web mode", async () => {
    const prefs = await import("./preferences");
    storage.set("vi3code:device", JSON.stringify({ chatWidth: "wide" }));
    await prefs.updatePreferences({ followUpBehavior: "steer" });
    expect(prefs.devicePreferences()).toEqual({
      chatWidth: "wide",
      followUpBehavior: "steer",
    });
    expect(JSON.parse(storage.get("vi3code:device")!)).toEqual({
      chatWidth: "wide",
      followUpBehavior: "steer",
    });
  });

  it("keeps merged snapshot in memory without throwing when setItem fails", async () => {
    const prefs = await import("./preferences");
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
    });
    await expect(prefs.updatePreferences({ chatWidth: "full" })).resolves.toBeUndefined();
    expect(prefs.devicePreferences().chatWidth).toBe("full");
    await prefs.loadPreferences();
    expect(prefs.devicePreferences().chatWidth).toBe("full");
  });

  it("serializes loadPreferences with writes so stale loads cannot clobber writes", async () => {
    let settings: Record<string, unknown> = { chatWidth: "comfortable" };
    let resolveFirst: ((v: Record<string, unknown>) => void) | undefined;
    const getClientSettings = vi.fn(() => {
      if (!resolveFirst) {
        return new Promise<Record<string, unknown>>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve({ ...settings });
    });
    const setClientSettings = vi.fn(async (next: Record<string, unknown>) => {
      settings = next;
    });
    vi.stubGlobal("window", {
      desktopBridge: { getClientSettings, setClientSettings },
    });

    const prefs = await import("./preferences");
    const firstLoad = prefs.loadPreferences();
    const pendingWrite = prefs.updatePreferences({ followUpBehavior: "steer" });
    await vi.waitFor(() => expect(resolveFirst).toBeDefined());
    resolveFirst!({ chatWidth: "comfortable" });
    await Promise.all([firstLoad, pendingWrite]);
    expect(setClientSettings).toHaveBeenCalledWith({
      chatWidth: "comfortable",
      followUpBehavior: "steer",
    });
    expect(prefs.devicePreferences()).toEqual({
      chatWidth: "comfortable",
      followUpBehavior: "steer",
    });
  });

  it("returns boolean | null from rawAudioChoice while preserving JSON string storage (BUG-P43)", async () => {
    const prefs = await import("./preferences");
    expect(prefs.rawAudioChoice()).toBeNull();
    prefs.setRawAudio(true);
    expect(storage.get("t3code:voice-raw-audio:v1")).toBe("true");
    expect(prefs.rawAudioChoice()).toBe(true);
    prefs.setRawAudio(false);
    expect(storage.get("t3code:voice-raw-audio:v1")).toBe("false");
    expect(prefs.rawAudioChoice()).toBe(false);
  });

  it("ignores undefined environmentId override key in projectGroupKey (BUG-P42)", async () => {
    const prefs = await import("./preferences");
    const project = {
      id: "p1",
      title: "App",
      workspaceRoot: "/repo",
      repositoryIdentity: { canonicalKey: "github.com/org/repo", rootPath: "/repo" },
    };
    const key = prefs.projectGroupKey(
      project as never,
      {
        sidebarProjectGroupingMode: "repository",
        sidebarProjectGroupingOverrides: { "undefined:/repo": "separate" },
      },
      undefined,
    );
    expect(key).toBe("repo:github.com/org/repo");
  });
});
