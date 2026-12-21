import type { ThreadGroup, ThreadGroupColor, ThreadGroupIcon, ThreadShell } from "./types";

export interface ThreadGroupPaletteEntry {
  readonly id: ThreadGroupColor;
  readonly label: string;
  readonly hex: string;
  readonly text: string;
  readonly tintBg: string;
  readonly tintBorder: string;
}

export const THREAD_GROUP_PALETTE: ReadonlyArray<ThreadGroupPaletteEntry> = [
  { id: "gray", label: "Gray", hex: "#94a3b8", text: "#cbd5e1", tintBg: "rgba(148, 163, 184, 0.11)", tintBorder: "rgba(148, 163, 184, 0.24)" },
  { id: "red", label: "Red", hex: "#ef4444", text: "#f87171", tintBg: "rgba(248, 113, 113, 0.11)", tintBorder: "rgba(248, 113, 113, 0.26)" },
  { id: "orange", label: "Orange", hex: "#f97316", text: "#fb923c", tintBg: "rgba(251, 146, 60, 0.11)", tintBorder: "rgba(251, 146, 60, 0.26)" },
  { id: "amber", label: "Amber", hex: "#f59e0b", text: "#fbbf24", tintBg: "rgba(251, 191, 36, 0.11)", tintBorder: "rgba(251, 191, 36, 0.26)" },
  { id: "yellow", label: "Yellow", hex: "#eab308", text: "#facc15", tintBg: "rgba(250, 204, 21, 0.10)", tintBorder: "rgba(250, 204, 21, 0.24)" },
  { id: "lime", label: "Lime", hex: "#84cc16", text: "#a3e635", tintBg: "rgba(163, 230, 53, 0.10)", tintBorder: "rgba(163, 230, 53, 0.24)" },
  { id: "green", label: "Green", hex: "#22c55e", text: "#4ade80", tintBg: "rgba(74, 222, 128, 0.11)", tintBorder: "rgba(74, 222, 128, 0.25)" },
  { id: "emerald", label: "Emerald", hex: "#10b981", text: "#34d399", tintBg: "rgba(52, 211, 153, 0.11)", tintBorder: "rgba(52, 211, 153, 0.25)" },
  { id: "teal", label: "Teal", hex: "#14b8a6", text: "#2dd4bf", tintBg: "rgba(45, 212, 191, 0.11)", tintBorder: "rgba(45, 212, 191, 0.25)" },
  { id: "cyan", label: "Cyan", hex: "#06b6d4", text: "#22d3ee", tintBg: "rgba(34, 211, 238, 0.11)", tintBorder: "rgba(34, 211, 238, 0.25)" },
  { id: "sky", label: "Sky", hex: "#0ea5e9", text: "#38bdf8", tintBg: "rgba(56, 189, 248, 0.11)", tintBorder: "rgba(56, 189, 248, 0.25)" },
  { id: "blue", label: "Blue", hex: "#3b82f6", text: "#60a5fa", tintBg: "rgba(96, 165, 250, 0.11)", tintBorder: "rgba(96, 165, 250, 0.26)" },
  { id: "indigo", label: "Indigo", hex: "#6366f1", text: "#818cf8", tintBg: "rgba(129, 140, 248, 0.12)", tintBorder: "rgba(129, 140, 248, 0.28)" },
  { id: "violet", label: "Violet", hex: "#8b5cf6", text: "#a78bfa", tintBg: "rgba(167, 139, 250, 0.12)", tintBorder: "rgba(167, 139, 250, 0.28)" },
  { id: "purple", label: "Purple", hex: "#a855f7", text: "#c084fc", tintBg: "rgba(192, 132, 252, 0.12)", tintBorder: "rgba(192, 132, 252, 0.28)" },
  { id: "fuchsia", label: "Fuchsia", hex: "#d946ef", text: "#e879f9", tintBg: "rgba(232, 121, 249, 0.11)", tintBorder: "rgba(232, 121, 249, 0.26)" },
  { id: "pink", label: "Pink", hex: "#ec4899", text: "#f472b6", tintBg: "rgba(244, 114, 182, 0.11)", tintBorder: "rgba(244, 114, 182, 0.26)" },
  { id: "rose", label: "Rose", hex: "#f43f5e", text: "#fb7185", tintBg: "rgba(251, 113, 133, 0.11)", tintBorder: "rgba(251, 113, 133, 0.26)" },
];

const PALETTE_BY_ID = new Map(THREAD_GROUP_PALETTE.map((entry) => [entry.id, entry]));

export function getThreadGroupPalette(color?: ThreadGroupColor | null): ThreadGroupPaletteEntry | undefined {
  return color ? PALETTE_BY_ID.get(color) : undefined;
}

export function getThreadGroupIconColor(icon?: ThreadGroupIcon | null): ThreadGroupColor | undefined {
  if (!icon || icon.kind === "emoji") return undefined;
  return icon.color;
}

export function getThreadGroupTint(group?: ThreadGroup | null): ThreadGroupPaletteEntry | undefined {
  const color = getThreadGroupIconColor(group?.icon);
  return color ? getThreadGroupPalette(color) : undefined;
}

export function createThreadGroupId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `grp_${slug ? `${slug}_` : ""}${rand}`.slice(0, 64);
}

export function collectExistingThreadGroups(threads: ReadonlyArray<ThreadShell>): ThreadGroup[] {
  const byId = new Map<string, { group: ThreadGroup; latestMs: number }>();
  for (const thread of threads) {
    if (thread.deletedAt || thread.archivedAt || !thread.group?.id) continue;
    const ms = Date.parse(thread.updatedAt ?? thread.createdAt) || 0;
    const existing = byId.get(thread.group.id);
    if (!existing) {
      byId.set(thread.group.id, { group: thread.group, latestMs: ms });
    } else {
      const icon = existing.group.icon ?? thread.group.icon;
      byId.set(thread.group.id, {
        group: ms >= existing.latestMs ? { ...thread.group, ...(icon ? { icon: thread.group.icon ?? icon } : {}) } : { ...existing.group, ...(icon ? { icon } : {}) },
        latestMs: Math.max(existing.latestMs, ms),
      });
    }
  }
  return [...byId.values()]
    .sort((a, b) => b.latestMs - a.latestMs || a.group.name.localeCompare(b.group.name))
    .map((entry) => entry.group);
}

export const THREAD_GROUP_LUCIDE_ICONS = [
  "layers",
  "folder",
  "sparkles",
  "rocket",
  "flame",
  "bug",
  "wrench",
  "code",
  "terminal",
  "git-branch",
  "shield",
  "star",
  "zap",
  "compass",
  "book-open",
  "cpu",
] as const;

export const THREAD_GROUP_EMOJIS = [
  "🚀", "✨", "🔥", "🐛", "🧩", "⚡", "🛠️", "📦", "🎯", "🎨", "🔒", "🧪",
] as const;
