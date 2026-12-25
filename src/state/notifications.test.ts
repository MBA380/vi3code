import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_SETTINGS_STORAGE_KEY,
  getNotificationSettings,
  hashNotificationTag,
  nextNotificationTag,
  playNotificationChime,
  reloadNotificationSettings,
  resetNotificationAudioState,
  shouldNotifyTransition,
  subscribeNotificationSettings,
  toggleNotificationsMuted,
  updateNotificationSettings,
  updateUnreadBadge,
} from "./notifications";

describe("notifications", () => {
  const originalLocalStorage = globalThis.localStorage;
  const originalDocument = globalThis.document;
  const originalWindow = globalThis.window;
  const originalAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;
  let storage = new Map<string, string>();

  beforeEach(() => {
    storage = new Map();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
        removeItem: (k: string) => void storage.delete(k),
      },
    });
    resetNotificationAudioState();
    reloadNotificationSettings();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: originalLocalStorage });
    Object.defineProperty(globalThis, "document", { configurable: true, value: originalDocument });
    Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: originalAudioContext });
    resetNotificationAudioState();
  });

  it("persists notification settings and recovers from corrupt storage", () => {
    expect(getNotificationSettings()).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    const onChange = vi.fn();
    const unsub = subscribeNotificationSettings(onChange);

    updateNotificationSettings({ mode: "sound", onlyWhenNeeded: true });
    expect(JSON.parse(storage.get(NOTIFICATION_SETTINGS_STORAGE_KEY)!)).toEqual({
      mode: "sound",
      onlyWhenNeeded: true,
      muted: false,
    });
    expect(toggleNotificationsMuted().muted).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(2);

    storage.set(NOTIFICATION_SETTINGS_STORAGE_KEY, "{broken-json");
    expect(reloadNotificationSettings()).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    unsub();
  });

  it("hashes notification tags with 64-bit FNV-1a into 16 hex chars", () => {
    const tagA = hashNotificationTag("env-1", "thread-abc");
    const tagB = hashNotificationTag("env-1", "thread-def");
    expect(tagA).toMatch(/^[0-9a-f]{16}$/);
    expect(tagA).toBe(hashNotificationTag("env-1", "thread-abc"));
    expect(tagA).not.toBe(tagB);

    const seq1 = nextNotificationTag("env-1", "thread-abc", true);
    const seq2 = nextNotificationTag("env-1", "thread-abc", true);
    expect(seq1.startsWith(`${tagA}-`)).toBe(true);
    expect(seq1).not.toBe(seq2);
  });

  it("evaluates shouldNotifyTransition suppressing initial, archived, snoozed, muted, and focused thread", () => {
    expect(shouldNotifyTransition(null, "idle")).toBeNull();
    expect(shouldNotifyTransition(undefined, "waiting")).toBeNull();
    expect(shouldNotifyTransition("running", "idle", { archived: true })).toBeNull();
    expect(shouldNotifyTransition("running", "idle", { snoozed: true })).toBeNull();
    expect(shouldNotifyTransition("running", "idle", { muted: true })).toBeNull();
    expect(shouldNotifyTransition("running", "idle", { mode: "off" })).toBeNull();
    expect(shouldNotifyTransition("running", "idle", { isFocusedActiveThread: true })).toBeNull();

    expect(shouldNotifyTransition("running", "idle")).toBe("completion");
    expect(shouldNotifyTransition("running", "completed")).toBe("completion");
    expect(shouldNotifyTransition("running", "failed")).toBe("completion");
    expect(shouldNotifyTransition("running", "idle", { onlyWhenNeeded: true })).toBeNull();
    expect(shouldNotifyTransition("running", "failed", { onlyWhenNeeded: true })).toBe("completion");
    expect(shouldNotifyTransition("running", "waiting")).toBe("input");
    expect(
      shouldNotifyTransition("idle", "idle", {
        prevPendingRuntimeRequest: false,
        pendingRuntimeRequest: true,
      }),
    ).toBe("input");
    expect(shouldNotifyTransition("idle", "running")).toBeNull();
  });

  it("synthesizes Web Audio chimes lazily with burst coalescing", () => {
    const start = vi.fn();
    const stop = vi.fn();
    const connect = vi.fn();
    const resume = vi.fn().mockResolvedValue(undefined);
    const createOscillator = vi.fn(() => ({
      type: "sine",
      frequency: { setValueAtTime: vi.fn() },
      connect,
      start,
      stop,
    }));
    const createGain = vi.fn(() => ({
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect,
    }));
    const AudioContextMock = vi.fn(() => ({
      state: "running",
      currentTime: 10,
      destination: {},
      resume,
      createOscillator,
      createGain,
    }));
    Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: AudioContextMock });

    expect(playNotificationChime("completion", 1000)).toBe(true);
    expect(AudioContextMock).toHaveBeenCalledTimes(1);
    expect(createOscillator).toHaveBeenCalledTimes(2);
    // Coalesced within cooldown
    expect(playNotificationChime("completion", 1200)).toBe(false);
    expect(createOscillator).toHaveBeenCalledTimes(2);
    // Different kind can play immediately
    expect(playNotificationChime("input", 1200)).toBe(true);
    expect(AudioContextMock).toHaveBeenCalledTimes(1);
    // After cooldown
    expect(playNotificationChime("completion", 1700)).toBe(true);
  });

  it("updates document title and desktopBridge notification badge", () => {
    const doc = { title: "vi3code" };
    const setNotificationBadge = vi.fn();
    Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { desktopBridge: { setNotificationBadge } },
    });

    updateUnreadBadge(3);
    expect(doc.title).toBe("(3) vi3code");
    expect(setNotificationBadge).toHaveBeenCalledWith({ count: 3 });

    updateUnreadBadge(-2);
    expect(doc.title).toBe("vi3code");
    expect(setNotificationBadge).toHaveBeenCalledWith({ count: 0 });
  });
});
