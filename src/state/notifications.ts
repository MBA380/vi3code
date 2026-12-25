export type NotificationMode = "off" | "notifications" | "sound" | "notifications-and-sound";
export type NotificationKind = "completion" | "input";

export interface NotificationSettings {
  readonly mode: NotificationMode;
  readonly onlyWhenNeeded: boolean;
  readonly muted: boolean;
}

export const NOTIFICATION_SETTINGS_STORAGE_KEY = "vi3code:notifications:v1";

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  mode: "notifications-and-sound",
  onlyWhenNeeded: false,
  muted: false,
};

const VALID_MODES = new Set<NotificationMode>([
  "off",
  "notifications",
  "sound",
  "notifications-and-sound",
]);

function readSettingsFromStorage(): NotificationSettings {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_NOTIFICATION_SETTINGS;
    const raw = localStorage.getItem(NOTIFICATION_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_SETTINGS;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_NOTIFICATION_SETTINGS;
    }
    const mode =
      typeof parsed.mode === "string" && VALID_MODES.has(parsed.mode as NotificationMode)
        ? (parsed.mode as NotificationMode)
        : DEFAULT_NOTIFICATION_SETTINGS.mode;
    return {
      mode,
      onlyWhenNeeded:
        typeof parsed.onlyWhenNeeded === "boolean"
          ? parsed.onlyWhenNeeded
          : DEFAULT_NOTIFICATION_SETTINGS.onlyWhenNeeded,
      muted:
        typeof parsed.muted === "boolean"
          ? parsed.muted
          : DEFAULT_NOTIFICATION_SETTINGS.muted,
    };
  } catch {
    return DEFAULT_NOTIFICATION_SETTINGS;
  }
}

let cachedSettings: NotificationSettings = readSettingsFromStorage();
const settingsListeners = new Set<() => void>();

function emitSettings(): void {
  for (const listener of settingsListeners) listener();
}

export function getNotificationSettings(): NotificationSettings {
  return cachedSettings;
}

export function subscribeNotificationSettings(listener: () => void): () => void {
  settingsListeners.add(listener);
  return () => {
    settingsListeners.delete(listener);
  };
}

export function updateNotificationSettings(
  patch: Partial<NotificationSettings>,
): NotificationSettings {
  const nextMode =
    patch.mode && VALID_MODES.has(patch.mode) ? patch.mode : cachedSettings.mode;
  const next: NotificationSettings = {
    mode: nextMode,
    onlyWhenNeeded: patch.onlyWhenNeeded ?? cachedSettings.onlyWhenNeeded,
    muted: patch.muted ?? cachedSettings.muted,
  };
  cachedSettings = next;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(NOTIFICATION_SETTINGS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Keep in-memory state if storage is unavailable.
  }
  emitSettings();
  return next;
}

export function toggleNotificationsMuted(): NotificationSettings {
  return updateNotificationSettings({ muted: !cachedSettings.muted });
}

export function reloadNotificationSettings(): NotificationSettings {
  cachedSettings = readSettingsFromStorage();
  emitSettings();
  return cachedSettings;
}

const FNV_OFFSET_BASIS_64 = 0xcbf29ce484222325n;
const FNV_PRIME_64 = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

/**
 * 64-bit FNV-1a hash of `${envId}:${threadId}` rendered as a 16-char lowercase hex tag.
 * Windows silently drops raw long notification tags.
 */
export function hashNotificationTag(envId: string, threadId: string): string {
  const input = `${envId}:${threadId}`;
  const bytes = new TextEncoder().encode(input);
  let hash = FNV_OFFSET_BASIS_64;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= BigInt(bytes[i]!);
    hash = (hash * FNV_PRIME_64) & MASK_64;
  }
  return hash.toString(16).padStart(16, "0");
}

let notificationSequence = 0;

export function nextNotificationTag(
  envId: string,
  threadId: string,
  appendSequence = false,
): string {
  const base = hashNotificationTag(envId, threadId);
  if (!appendSequence) return base;
  notificationSequence += 1;
  return `${base}-${notificationSequence}`;
}

export interface TransitionNotifyOptions {
  readonly archived?: boolean;
  readonly snoozed?: boolean;
  readonly muted?: boolean;
  readonly mode?: NotificationMode;
  readonly onlyWhenNeeded?: boolean;
  readonly isFocusedActiveThread?: boolean;
  readonly pendingRuntimeRequest?: boolean;
  readonly prevPendingRuntimeRequest?: boolean;
}

const ACTIVE_WORK_STATUSES = new Set(["preparing", "starting", "running", "queued"]);
const COMPLETION_STATUSES = new Set(["idle", "completed", "failed", "interrupted", "cancelled"]);

/**
 * Pure decision helper returning which notification kind should fire for a thread status transition,
 * or `null` when suppressed (initial sighting, archived, snoozed, muted, off mode, active focused thread).
 */
export function shouldNotifyTransition(
  prevStatus: string | null | undefined,
  nextStatus: string | null | undefined,
  opts: TransitionNotifyOptions = {},
): NotificationKind | null {
  // Suppress initial sighting of an existing thread.
  if (!prevStatus || !nextStatus) return null;
  if (opts.archived || opts.snoozed || opts.muted) return null;
  if (opts.mode === "off") return null;
  if (opts.isFocusedActiveThread) return null;

  const newlyPendingRequest =
    Boolean(opts.pendingRuntimeRequest) && !opts.prevPendingRuntimeRequest;
  if (newlyPendingRequest) return "input";

  if (prevStatus === nextStatus) return null;

  const wasWorking = ACTIVE_WORK_STATUSES.has(prevStatus);
  if (!wasWorking) return null;

  if (nextStatus === "waiting") return "input";

  if (COMPLETION_STATUSES.has(nextStatus)) {
    if (opts.onlyWhenNeeded && nextStatus !== "failed") return null;
    return "completion";
  }

  return null;
}

const CHIME_COOLDOWN_MS = 600;
let sharedAudioContext: AudioContext | null = null;
const playingUntil = new Map<NotificationKind, number>();

function getAudioContext(): AudioContext | null {
  if (sharedAudioContext) return sharedAudioContext;
  if (typeof globalThis === "undefined") return null;
  const g = globalThis as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (typeof Ctor !== "function") return null;
  try {
    sharedAudioContext = new Ctor();
    return sharedAudioContext;
  } catch {
    return null;
  }
}

export function resetNotificationAudioState(): void {
  sharedAudioContext = null;
  playingUntil.clear();
}

/**
 * Synthesizes a short Web Audio chime using a single lazy `AudioContext`
 * with burst coalescing. Requires no external audio assets.
 */
export function playNotificationChime(
  kind: NotificationKind,
  nowMs: number = Date.now(),
): boolean {
  const until = playingUntil.get(kind) ?? 0;
  if (nowMs < until) return false;

  const ctx = getAudioContext();
  if (!ctx || ctx.state === "closed") return false;

  playingUntil.set(kind, nowMs + CHIME_COOLDOWN_MS);
  try {
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      void ctx.resume().catch(() => {});
    }
    const baseTime = ctx.currentTime;
    const notes =
      kind === "completion"
        ? [
            { freq: 523.25, start: 0, duration: 0.14 },
            { freq: 659.25, start: 0.1, duration: 0.22 },
          ]
        : [
            { freq: 440, start: 0, duration: 0.12 },
            { freq: 587.33, start: 0.14, duration: 0.18 },
          ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(note.freq, baseTime + note.start);
      gain.gain.setValueAtTime(0.001, baseTime + note.start);
      gain.gain.exponentialRampToValueAtTime(0.12, baseTime + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, baseTime + note.start + note.duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(baseTime + note.start);
      osc.stop(baseTime + note.start + note.duration + 0.02);
    }
    return true;
  } catch {
    return false;
  }
}

export function updateUnreadBadge(count: number): void {
  const normalized = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (typeof document !== "undefined") {
    document.title = normalized > 0 ? `(${normalized}) vi3code` : "vi3code";
  }
  if (typeof window !== "undefined") {
    const bridge = (
      window as {
        desktopBridge?: { setNotificationBadge?: (payload: { count: number }) => void };
      }
    ).desktopBridge;
    bridge?.setNotificationBadge?.({ count: normalized });
  }
}
