import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Bug,
  Check,
  Code,
  Compass,
  Cpu,
  Flame,
  Folder,
  GitBranch,
  Layers,
  Plus,
  Rocket,
  Shield,
  Sparkles,
  Star,
  Terminal,
  Trash2,
  Ungroup,
  Wrench,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import {
  THREAD_GROUP_EMOJIS,
  THREAD_GROUP_LUCIDE_ICONS,
  THREAD_GROUP_PALETTE,
  collectExistingThreadGroups,
  createThreadGroupId,
  getThreadGroupIconColor,
  getThreadGroupPalette,
} from "../protocol/threadGroups";
import type { ThreadGroup, ThreadGroupColor, ThreadGroupIcon, ThreadShell } from "../protocol/types";
import { workspaceStore, type ThreadGroupModalRequest } from "../state/store";

const LUCIDE_MAP: Record<string, LucideIcon> = {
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
  const Icon = LUCIDE_MAP[icon.name] ?? Layers;
  return <Icon size={size} className="shrink-0" style={colorStyle} />;
};

interface ThreadGroupModalProps {
  readonly request: ThreadGroupModalRequest | null;
  readonly threads: ReadonlyArray<ThreadShell>;
  readonly threadGroupsEnabled: boolean;
  readonly onClose: () => void;
}

export const ThreadGroupModal: React.FC<ThreadGroupModalProps> = ({
  request,
  threads,
  threadGroupsEnabled,
  onClose,
}) => {
  const existingGroups = useMemo(() => collectExistingThreadGroups(threads), [threads]);
  const targetThreads = useMemo(() => {
    const ids = request?.threadIds?.length
      ? request.threadIds
      : request?.threadId
        ? [request.threadId]
        : [];
    const idSet = new Set(ids);
    return threads.filter((t) => idSet.has(t.id));
  }, [request?.threadId, request?.threadIds, threads]);
  const targetThread = targetThreads.length === 1 ? targetThreads[0]! : null;
  const anyGrouped = targetThreads.some((t) => Boolean(t.group));
  const sharedGroupId =
    targetThreads.length > 0 && targetThreads.every((t) => t.group?.id && t.group.id === targetThreads[0]!.group?.id)
      ? targetThreads[0]!.group!.id
      : null;
  const isEdit = request?.mode === "edit";
  const initialGroup = isEdit ? request?.group : undefined;

  const [name, setName] = useState(initialGroup?.name ?? "");
  const [iconKind, setIconKind] = useState<ThreadGroupIcon["kind"]>(initialGroup?.icon?.kind ?? "lucide");
  const [lucideName, setLucideName] = useState<string>(
    initialGroup?.icon?.kind === "lucide" ? initialGroup.icon.name : "layers",
  );
  const [emoji, setEmoji] = useState<string>(
    initialGroup?.icon?.kind === "emoji" ? initialGroup.icon.emoji : "✨",
  );
  const [monogram, setMonogram] = useState<string>(
    initialGroup?.icon?.kind === "monogram" ? initialGroup.icon.text : "TG",
  );
  const [color, setColor] = useState<ThreadGroupColor>(
    getThreadGroupIconColor(initialGroup?.icon) ?? "violet",
  );
  const [showCreateForm, setShowCreateForm] = useState<boolean>(isEdit || existingGroups.length === 0);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!request) return;
    if (showCreateForm || isEdit) {
      requestAnimationFrame(() => nameRef.current?.focus());
    }
  }, [request, showCreateForm, isEdit]);

  useEffect(() => {
    if (!request) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [request, onClose]);

  if (!request) return null;

  const buildIcon = (): ThreadGroupIcon => {
    if (iconKind === "emoji") {
      return { kind: "emoji", emoji: emoji.trim() || "✨" };
    }
    if (iconKind === "monogram") {
      const cleaned = (monogram.trim() || name.trim().slice(0, 2) || "G").replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2) || "G";
      return { kind: "monogram", text: cleaned, color };
    }
    return { kind: "lucide", name: lucideName, color };
  };

  const assignToGroup = async (group: ThreadGroup) => {
    if (targetThreads.length === 0 || busy) return;
    setBusy(true);
    try {
      if (!threadGroupsEnabled) {
        await workspaceStore.setThreadGroupsEnabled(true);
      }
      const ok = await workspaceStore.setThreadsGroup(
        targetThreads.map((t) => t.id),
        group,
      );
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      if (!threadGroupsEnabled) {
        await workspaceStore.setThreadGroupsEnabled(true);
      }
      const icon = buildIcon();
      if (isEdit && initialGroup) {
        const nextGroup: ThreadGroup = { id: initialGroup.id, name: trimmed, icon };
        const ok = await workspaceStore.updateGroupForAllMembers(initialGroup.id, nextGroup);
        if (ok) onClose();
      } else if (targetThreads.length > 0) {
        const nextGroup: ThreadGroup = { id: createThreadGroupId(trimmed), name: trimmed, icon };
        const ok = await workspaceStore.setThreadsGroup(
          targetThreads.map((t) => t.id),
          nextGroup,
        );
        if (ok) onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveFromGroup = async () => {
    if (targetThreads.length === 0 || busy) return;
    setBusy(true);
    try {
      const ok = await workspaceStore.setThreadsGroup(
        targetThreads.map((t) => t.id),
        null,
      );
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleDissolveGroup = async () => {
    if (!initialGroup || busy) return;
    setBusy(true);
    try {
      const ok = await workspaceStore.updateGroupForAllMembers(initialGroup.id, null);
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  };

  const previewIcon = buildIcon();
  const previewTint = getThreadGroupPalette(getThreadGroupIconColor(previewIcon));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label={isEdit ? "Edit thread group" : "Thread group"}
        className="w-full max-w-[440px] rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] text-[var(--text-primary)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold">
              {isEdit
                ? "Edit thread group"
                : targetThreads.length > 1
                  ? `Add ${targetThreads.length} threads to group`
                  : targetThread?.group
                    ? "Move to group"
                    : "Add to group"}
            </h2>
            {!isEdit && targetThread && (
              <p className="text-[11.5px] text-[var(--text-muted)] truncate mt-0.5">
                {targetThread.title}
              </p>
            )}
            {!isEdit && targetThreads.length > 1 && (
              <p className="text-[11.5px] text-[var(--text-muted)] truncate mt-0.5">
                {targetThreads.length} selected threads
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-4 space-y-3 max-h-[75dvh] overflow-y-auto">
          {!threadGroupsEnabled && (
            <div className="rounded-lg border border-[var(--amber)]/35 bg-[var(--amber)]/10 px-3 py-2 text-[12px] text-[var(--amber)]">
              Thread groups is currently off in T3 Code Labs — saving will turn it on automatically.
            </div>
          )}

          {!isEdit && existingGroups.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)] px-1">
                Existing groups
              </div>
              {existingGroups.map((g) => {
                const isCurrent = sharedGroupId === g.id;
                const tint = getThreadGroupPalette(getThreadGroupIconColor(g.icon));
                const count = threads.filter((t) => !t.deletedAt && !t.archivedAt && t.group?.id === g.id).length;
                return (
                  <button
                    key={g.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void assignToGroup(g)}
                    style={tint ? { backgroundColor: tint.tintBg, borderColor: tint.tintBorder } : undefined}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left text-[13px] transition-colors cursor-pointer ${
                      tint
                        ? "hover:brightness-110"
                        : "border-[var(--border)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <ThreadGroupBadgeIcon icon={g.icon} size={15} />
                    <span className="truncate font-medium flex-1">{g.name}</span>
                    <span className="text-[11px] font-mono text-[var(--text-muted)]">{count}</span>
                    {isCurrent && <Check size={14} className="text-[var(--accent)] shrink-0" />}
                  </button>
                );
              })}

              {anyGrouped && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRemoveFromGroup()}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xl border border-[var(--border)] text-[12.5px] text-[var(--text-secondary)] hover:text-[var(--red)] hover:border-[var(--red)]/40 hover:bg-[var(--red)]/5 cursor-pointer transition-colors"
                >
                  <Ungroup size={14} />
                  <span>
                    {targetThread?.group
                      ? `Remove from "${targetThread.group.name}"`
                      : `Remove ${targetThreads.filter((t) => t.group).length} thread(s) from group`}
                  </span>
                </button>
              )}

              {!showCreateForm && (
                <button
                  type="button"
                  onClick={() => setShowCreateForm(true)}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-dashed border-[var(--border)] text-[12.5px] text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer transition-colors"
                >
                  <Plus size={14} />
                  <span>New group…</span>
                </button>
              )}
            </div>
          )}

          {(showCreateForm || isEdit) && (
            <form onSubmit={(e) => void handleSubmitForm(e)} className="space-y-3">
              {!isEdit && existingGroups.length > 0 && (
                <div className="pt-1 border-t border-[var(--border)] text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  Create new group
                </div>
              )}

              {/* Live preview pill */}
              <div
                className="flex items-center gap-2 px-3 py-2 rounded-xl border"
                style={{
                  backgroundColor: previewTint?.tintBg ?? "var(--bg-elevated)",
                  borderColor: previewTint?.tintBorder ?? "var(--border)",
                }}
              >
                <ThreadGroupBadgeIcon icon={previewIcon} size={15} />
                <span className="text-[13px] font-medium truncate">
                  {name.trim() || "Group name"}
                </span>
              </div>

              <div>
                <label className="block text-[11.5px] text-[var(--text-muted)] mb-1">
                  Group name
                </label>
                <input
                  ref={nameRef}
                  type="text"
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Auth refactor, Release v2, Bug bash…"
                  className="w-full px-3 py-2 rounded-lg bg-[var(--bg-app)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              {/* Icon kind selector */}
              <div className="flex items-center gap-1 bg-[var(--bg-app)] p-1 rounded-lg border border-[var(--border)] text-[12px]">
                {(["lucide", "emoji", "monogram"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setIconKind(k)}
                    className={`flex-1 py-1 rounded-md capitalize cursor-pointer transition-colors ${
                      iconKind === k
                        ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {k === "lucide" ? "Icon" : k}
                  </button>
                ))}
              </div>

              {iconKind === "lucide" && (
                <div className="grid grid-cols-8 gap-1.5">
                  {THREAD_GROUP_LUCIDE_ICONS.map((iconName) => {
                    const Icon = LUCIDE_MAP[iconName] ?? Layers;
                    const selected = lucideName === iconName;
                    return (
                      <button
                        key={iconName}
                        type="button"
                        title={iconName}
                        onClick={() => setLucideName(iconName)}
                        className={`h-8 rounded-lg flex items-center justify-center border cursor-pointer transition-colors ${
                          selected
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "border-[var(--border)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <Icon size={15} />
                      </button>
                    );
                  })}
                </div>
              )}

              {iconKind === "emoji" && (
                <div className="space-y-2">
                  <div className="grid grid-cols-6 gap-1.5">
                    {THREAD_GROUP_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => setEmoji(em)}
                        className={`h-8 rounded-lg flex items-center justify-center border text-[15px] cursor-pointer ${
                          emoji === em
                            ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                            : "border-[var(--border)] bg-[var(--bg-app)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    maxLength={8}
                    value={emoji}
                    onChange={(e) => setEmoji(e.target.value)}
                    placeholder="Or type any emoji"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-app)] border border-[var(--border)] text-[12.5px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              )}

              {iconKind === "monogram" && (
                <input
                  type="text"
                  maxLength={2}
                  value={monogram}
                  onChange={(e) => setMonogram(e.target.value)}
                  placeholder="1–2 letters (e.g. UI)"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-app)] border border-[var(--border)] text-[13px] font-mono uppercase text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
              )}

              {iconKind !== "emoji" && (
                <div>
                  <div className="text-[11.5px] text-[var(--text-muted)] mb-1.5">
                    Icon &amp; background tint color
                  </div>
                  <div className="grid grid-cols-9 gap-1.5">
                    {THREAD_GROUP_PALETTE.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        title={entry.label}
                        onClick={() => setColor(entry.id)}
                        className={`h-6 w-6 rounded-full mx-auto flex items-center justify-center cursor-pointer transition-transform ${
                          color === entry.id ? "ring-2 ring-offset-2 ring-offset-[var(--bg-panel)] ring-white scale-110" : "hover:scale-105"
                        }`}
                        style={{ backgroundColor: entry.hex }}
                      >
                        {color === entry.id && <Check size={12} className="text-black/80 stroke-[3]" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-[var(--border)] gap-2">
                {isEdit ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDissolveGroup()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] text-[var(--red)] hover:bg-[var(--red)]/10 cursor-pointer"
                  >
                    <Trash2 size={13} />
                    <span>Dissolve group</span>
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-3 py-1.5 rounded-lg text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!name.trim() || busy}
                    className="px-3.5 py-1.5 rounded-lg text-[12.5px] font-medium bg-[var(--accent)] text-[var(--bg-app)] disabled:opacity-45 hover:brightness-110 cursor-pointer"
                  >
                    {isEdit ? "Save group" : "Create & add"}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
