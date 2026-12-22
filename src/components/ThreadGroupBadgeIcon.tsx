import React from "react";
import {
  BookOpen,
  Bug,
  Code,
  Compass,
  Cpu,
  Flame,
  Folder,
  GitBranch,
  Layers,
  Rocket,
  Shield,
  Sparkles,
  Star,
  Terminal,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { getThreadGroupPalette } from "../protocol/threadGroups";
import type { ThreadGroupIcon } from "../protocol/types";

export const THREAD_GROUP_LUCIDE_MAP: Record<string, LucideIcon> = {
  layers: Layers,
  folder: Folder,
  sparkles: Sparkles,
  rocket: Rocket,
  flame: Flame,
  bug: Bug,
  wrench: Wrench,
  code: Code,
  terminal: Terminal,
  "git-branch": GitBranch,
  shield: Shield,
  star: Star,
  zap: Zap,
  compass: Compass,
  "book-open": BookOpen,
  cpu: Cpu,
};

export const ThreadGroupBadgeIcon: React.FC<{
  readonly icon?: ThreadGroupIcon;
  readonly size?: number;
}> = ({ icon, size = 14 }) => {
  if (!icon) {
    return <Layers size={size} className="shrink-0 text-[var(--accent)]" />;
  }
  if (icon.kind === "emoji") {
    return (
      <span
        className="inline-flex items-center justify-center shrink-0 leading-none"
        style={{ width: size + 2, height: size + 2, fontSize: size }}
      >
        {icon.emoji}
      </span>
    );
  }
  const palette = getThreadGroupPalette(icon.color);
  const colorStyle = palette ? { color: palette.text } : undefined;
  if (icon.kind === "monogram") {
    return (
      <span
        className="inline-flex items-center justify-center shrink-0 rounded font-mono font-bold uppercase"
        style={{
          width: size + 4,
          height: size + 4,
          fontSize: Math.max(9, size - 4),
          color: palette?.text ?? "var(--accent)",
          backgroundColor: palette?.tintBg ?? "var(--accent-soft)",
          border: `1px solid ${palette?.tintBorder ?? "var(--border)"}`,
        }}
      >
        {(icon.text ?? "").slice(0, 2)}
      </span>
    );
  }
  const Icon = THREAD_GROUP_LUCIDE_MAP[icon.name] ?? Layers;
  return <Icon size={size} className="shrink-0" style={colorStyle} />;
};
