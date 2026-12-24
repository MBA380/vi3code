import { useSyncExternalStore } from "react";
import type { ProjectShell } from "../protocol/types";
import type { SpeechTranscriptionOptions } from "../protocol/voice";
import type { SidebarRowLayoutConfig } from "./sidebarRowLayout";

export type GroupMode = "repository" | "repository_path" | "separate";
export interface DevicePreferences extends Partial<SpeechTranscriptionOptions> {
  threadDetailsItems?: Record<string,boolean>;
  threadDetailsOrder?: string[];
  threadDetailsUsageEnabled?: boolean;
  boringSidebarEnabled?: boolean;
  sidebarThreadGroupTint?: boolean;
  sidebarWorkingShelfEnabled?: boolean;
  sidebarRowLayout?: SidebarRowLayoutConfig;
  sidebarRowLayoutSetAt?: string;
  chatWidth?: "comfortable" | "wide" | "full";
  sendShortcut?: "enter" | "mod-enter" | "mod-enter-multiline";
  followUpBehavior?: "queue" | "steer";
  usageLimitsShowUsed?: boolean;
  sidebarProjectGroupingMode?: GroupMode;
  sidebarProjectGroupingOverrides?: Record<string, GroupMode>;
  sidebarThreadSortOrder?: "updated_at" | "created_at";
  sidebarProjectSortOrder?: string;
  timestampFormat?: "locale" | "12-hour" | "24-hour";
  voiceMicrophones?: Array<{ deviceId?: string }>;
}
const RAW = "t3code:voice-raw-audio:v1";
const LOCAL = "vi3code:device";
let snapshot: DevicePreferences = {};
const listeners = new Set<() => void>();
export function useDevicePreferences() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => snapshot,
    () => snapshot,
  );
}
export function devicePreferences() {
  return snapshot;
}
export function rawAudioChoice(): boolean | null {
  try {
    const raw = localStorage.getItem(RAW);
    return raw === "true" ? true : raw === "false" ? false : null;
  } catch {
    return null;
  }
}
export function setRawAudio(on: boolean) {
  try {
    localStorage.setItem(RAW, JSON.stringify(on));
  } catch {
    // Storage may be unavailable or restricted.
  }
}
let webStorageDirty = false;
function readLocalStorage(): DevicePreferences {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOCAL) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
async function reloadPreferences() {
  if (window.desktopBridge?.getClientSettings) {
    snapshot = (await window.desktopBridge.getClientSettings()) ?? {};
  } else if (!webStorageDirty) {
    snapshot = readLocalStorage();
  }
  listeners.forEach((fn) => fn());
}
// The desktop bridge writes a complete client settings object. Serialize loads
// and patches and re-read before writing so adjacent calls preserve unrelated preferences.
let writes = Promise.resolve();
export function loadPreferences() {
  const load = writes.then(() => reloadPreferences());
  writes = load.catch(() => {});
  return load;
}
export function updatePreferences(patch: DevicePreferences) {
  const write = writes.then(() => persist(patch));
  writes = write.catch(() => {});
  return write;
}
async function persist(patch: DevicePreferences) {
  const bridge = window.desktopBridge;
  if (bridge?.getClientSettings && bridge.setClientSettings) {
    await bridge.setClientSettings({
      ...(await bridge.getClientSettings()),
      ...patch,
    });
    await reloadPreferences();
  } else {
    const stored = readLocalStorage();
    const merged = webStorageDirty ? { ...stored, ...snapshot, ...patch } : { ...stored, ...patch };
    snapshot = merged;
    try {
      localStorage.setItem(LOCAL, JSON.stringify(merged));
      webStorageDirty = false;
    } catch {
      webStorageDirty = true;
      // Storage may be unavailable or restricted; keep merged snapshot in memory.
    }
    listeners.forEach((fn) => fn());
  }
}

export function projectGroupKey(
  p: ProjectShell,
  prefs: DevicePreferences,
  environmentId?: string,
) {
  const repo = p.repositoryIdentity;
  const key = repo?.origin?.canonicalKey ?? repo?.canonicalKey;
  const path = p.workspaceRoot.replaceAll("\\", "/").replace(/\/+$/, "");
  const mode =
    (environmentId ? prefs.sidebarProjectGroupingOverrides?.[environmentId + ":" + path] : undefined) ??
    prefs.sidebarProjectGroupingMode ??
    "repository";
  if (!key || mode === "separate") return "project:" + p.id;
  const root = repo?.rootPath?.replaceAll("\\", "/").replace(/\/+$/, "");
  return (
    "repo:" +
    key +
    (mode === "repository_path" && root && path.startsWith(root + "/")
      ? "::" + path.slice(root.length + 1)
      : "")
  );
}
