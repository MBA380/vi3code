import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  CircleDot,
  Clock,
  FileText,
  GitBranch,
  GitPullRequest,
  Laptop,
  Plus,
  Shuffle,
  Sparkles,
  Square,
  Terminal,
  Type,
  X,
} from "lucide-react";
import { updatePreferences, useDevicePreferences } from "../state/preferences";
import {
  SIDEBAR_ROW_ITEM_MAP,
  SIDEBAR_ROW_ZONES,
  STOCK_SIDEBAR_ROW_LAYOUT,
  addSidebarRowSpacer,
  buildSidebarRowLayoutPatch,
  isDefaultSidebarRowLayout,
  isSameHeightRowLayout,
  moveSidebarRowToken,
  normalizeSidebarRowLayout,
  removeSidebarRowSpacer,
  setSidebarRowHeightMode,
  setSidebarRowItemForm,
  type NormalizedSidebarRowLayout,
  type SidebarRowForm,
  type SidebarRowItemId,
  type SidebarRowLayoutToken,
  type SidebarRowZone,
} from "../state/sidebarRowLayout";
import { workspaceStore } from "../state/store";
import { SidebarThreadRowContent, type SidebarThreadRowData } from "./SidebarThreadRowContent";

const ZONE_LABELS: Record<SidebarRowZone, string> = {
  top: "Top",
  middle: "Middle",
  bottom: "Bottom",
  hidden: "Hidden",
};

function renderItemIcon(id: SidebarRowItemId): React.ReactNode {
  const cls = "w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]";
  switch (id) {
    case "projectIcon":
      return <Square className={cls} />;
    case "projectName":
      return <FileText className={cls} />;
    case "time":
      return <Clock className={cls} />;
    case "title":
      return <Type className={cls} />;
    case "environment":
      return <Laptop className={cls} />;
    case "branch":
      return <GitBranch className={cls} />;
    case "terminals":
      return <Terminal className={cls} />;
    case "subagents":
      return <Bot className={cls} />;
    case "pullRequest":
      return <GitPullRequest className={cls} />;
    case "issues":
      return <CircleDot className={cls} />;
    case "agents":
      return <Sparkles className={cls} />;
  }
}

interface PreviewSampleSeed {
  readonly id: string;
  readonly title: string;
  readonly projectTitle?: string;
  readonly pinned?: boolean;
  readonly branch?: string | null;
  readonly worktreePath?: string | null;
  readonly runningTerminals?: number;
  readonly runningSubagents?: number;
  readonly pullRequest?: SidebarThreadRowData["pullRequest"];
  readonly issues?: SidebarThreadRowData["issues"];
  readonly provider: NonNullable<SidebarThreadRowData["provider"]>;
  readonly status: SidebarThreadRowData["status"];
  readonly ageText?: string;
  readonly unreadDot?: boolean;
  readonly envIndex: number;
}

const PREVIEW_SAMPLE_POOL: readonly PreviewSampleSeed[] = [
  {
    id: "p-1",
    projectTitle: "t3code",
    title: "Add dynamic workflows to mobile",
    branch: "feat/mobile-workflows",
    worktreePath: "/worktrees/t3code-mobile-workflows",
    pullRequest: { number: 18642, title: "feat: dynamic mobile workflows", state: "open" },
    issues: [
      { displayKey: "T3-412", title: "Mobile workflow runner" },
      { displayKey: "T3-419", title: "Offline queue" },
    ],
    runningSubagents: 2,
    provider: { id: "antigravity", driverKind: "antigravity", label: "Antigravity" },
    status: { kind: "working", elapsed: "4m" },
    envIndex: 0,
  },
  {
    id: "p-2",
    projectTitle: "website",
    title: "Rename the settings sections",
    branch: "chore/settings-copy",
    worktreePath: null,
    provider: { id: "codex", driverKind: "codex", label: "Codex" },
    status: { kind: "input" },
    envIndex: 1,
  },
  {
    id: "p-3",
    projectTitle: "t3code",
    title: "Fix the flaky deploy check across staging runners",
    branch: "fix/deploy-check",
    worktreePath: "/worktrees/t3code-deploy-check",
    runningTerminals: 1,
    pullRequest: { number: 18630, title: "fix: flaky deploy check", state: "merged" },
    issues: [{ displayKey: "41", title: "Intermittent staging failure" }],
    provider: { id: "claudeAgent", driverKind: "claudeAgent", label: "Claude" },
    status: { kind: "done" },
    envIndex: 0,
  },
  {
    id: "p-4",
    projectTitle: "website",
    title: "Upgrade the editor to the new API and migrate custom keymaps",
    branch: "feat/editor-v4",
    worktreePath: "/worktrees/website-editor-v4",
    pullRequest: { number: 18660, title: "feat: editor v4 migration", state: "open" },
    provider: { id: "antigravity", driverKind: "antigravity", label: "Antigravity" },
    status: { kind: "approval" },
    envIndex: 2,
  },
  {
    id: "p-5",
    projectTitle: "No project",
    pinned: true,
    title: "Draft release notes for v0.4",
    branch: null,
    worktreePath: null,
    provider: { id: "codex", driverKind: "codex", label: "Codex" },
    status: { kind: "woke" },
    envIndex: 1,
  },
  {
    id: "p-6",
    projectTitle: "vi3code",
    title: "Add customizable sidebar thread row layout editor",
    branch: "feat/sidebar-thread-rows",
    worktreePath: "/worktrees/vi3code-sidebar-rows",
    runningTerminals: 2,
    runningSubagents: 1,
    pullRequest: { number: 3564, title: "feat: sidebar row layout", state: "open" },
    issues: [{ displayKey: "2119", title: "Sidebar row customization" }],
    provider: { id: "antigravity", driverKind: "antigravity", label: "Antigravity" },
    status: { kind: "idle" },
    ageText: "6m",
    unreadDot: true,
    envIndex: 0,
  },
  {
    id: "p-7",
    projectTitle: "strata",
    title: "Pull changes from main",
    branch: "main",
    worktreePath: null,
    provider: { id: "claudeAgent", driverKind: "claudeAgent", label: "Claude" },
    status: { kind: "idle" },
    ageText: "1d",
    envIndex: 2,
  },
  {
    id: "p-8",
    projectTitle: "billing",
    title: "Idempotency keys for invoice retries",
    branch: "fix/idempotency",
    worktreePath: "/worktrees/billing-idempotency",
    runningTerminals: 1,
    provider: { id: "codex", driverKind: "codex", label: "Codex" },
    status: { kind: "snoozed", remaining: "2h" },
    envIndex: 1,
  },
];

function buildPreviewThreads(
  seed: number,
  multiEnv: boolean,
  primaryHost: string,
): Array<{ id: string; data: SidebarThreadRowData }> {
  const envs = [
    { label: primaryHost, tone: "text-[var(--text-muted)]" },
    { label: "mac-studio", tone: "text-[var(--cyan)]" },
    { label: "prod-eu", tone: "text-[var(--amber)]" },
  ];
  const n = PREVIEW_SAMPLE_POOL.length;
  const step = seed === 0 ? 1 : (seed % 3) + 1;
  const start = (seed * 3) % n;
  const picked: PreviewSampleSeed[] = [];
  const used = new Set<number>();
  for (let i = 0; picked.length < 5 && i < n * 2; i++) {
    const idx = (start + i * step) % n;
    if (used.has(idx)) continue;
    used.add(idx);
    picked.push(PREVIEW_SAMPLE_POOL[idx]!);
  }
  return picked.map((item) => {
    const env = multiEnv ? envs[item.envIndex % envs.length]! : envs[0]!;
    return {
      id: item.id,
      data: {
        title: item.title,
        projectTitle: item.projectTitle,
        pinned: item.pinned,
        environmentLabel: env.label,
        environmentTone: env.tone,
        branch: item.branch,
        worktreePath: item.worktreePath,
        runningTerminals: item.runningTerminals,
        runningSubagents: item.runningSubagents,
        pullRequest: item.pullRequest,
        issues: item.issues,
        provider: item.provider,
        status: item.status,
        ageText: item.ageText,
        unreadDot: item.unreadDot,
      },
    };
  });
}

interface DragPayload {
  readonly zone: SidebarRowZone;
  readonly index: number;
  readonly token: SidebarRowLayoutToken;
}

interface DropIndicator {
  readonly zone: SidebarRowZone;
  readonly index: number;
}

export const SidebarRowLayoutModal: React.FC<{ readonly hostname?: string }> = ({ hostname }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const prefs = useDevicePreferences();
  const [pending, setPending] = useState<NormalizedSidebarRowLayout | null>(null);
  const revisionRef = useRef(0);
  const [envPreviewMode, setEnvPreviewMode] = useState<"one" | "multiple">("one");
  const [previewSeed, setPreviewSeed] = useState(0);
  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);
  const dragRef = useRef<DragPayload | null>(null);
  const dropRef = useRef<DropIndicator | null>(null);

  const layout = useMemo(
    () => pending ?? normalizeSidebarRowLayout(prefs.sidebarRowLayout),
    [pending, prefs.sidebarRowLayout],
  );
  const isDefault = useMemo(() => isDefaultSidebarRowLayout(layout), [layout]);
  const sameHeight = isSameHeightRowLayout(layout);

  const previewThreads = useMemo(
    () => buildPreviewThreads(previewSeed, envPreviewMode === "multiple", hostname || "local"),
    [previewSeed, envPreviewMode, hostname],
  );

  const close = () => workspaceStore.setActiveModal(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) {
      el.showModal();
    }
    return () => {
      if (el?.open) {
        el.close();
      }
    };
  }, []);

  const commitLayout = (next: NormalizedSidebarRowLayout) => {
    const rev = ++revisionRef.current;
    setPending(next);
    void updatePreferences(buildSidebarRowLayoutPatch(next))
      .catch(() => workspaceStore.pushToast("Could not save sidebar row layout", "error"))
      .finally(() => {
        if (revisionRef.current === rev) setPending(null);
      });
  };

  const setDrag = (next: DragPayload | null) => {
    dragRef.current = next;
    setDragPayload(next);
  };

  const setDrop = (next: DropIndicator | null) => {
    dropRef.current = next;
    setDropIndicator(next);
  };

  const canDropIntoZone = (payload: DragPayload | null, zone: SidebarRowZone): boolean => {
    if (!payload) return false;
    if (zone === "hidden" && payload.token.id !== "spacer") {
      return SIDEBAR_ROW_ITEM_MAP[payload.token.id].canHide;
    }
    return true;
  };

  const executeDrop = (payload: DragPayload, target: DropIndicator) => {
    setDrag(null);
    setDrop(null);
    if (!canDropIntoZone(payload, target.zone)) return;
    const next = moveSidebarRowToken(layout, payload.zone, payload.index, target.zone, target.index);
    if (next !== layout) commitLayout(next);
  };

  const handleChipKeyDown = (
    e: React.KeyboardEvent,
    zone: SidebarRowZone,
    index: number,
    token: SidebarRowLayoutToken,
  ) => {
    if (e.target instanceof HTMLSelectElement) return;
    if (token.id === "spacer" && (e.key === "Delete" || e.key === "Backspace") && zone !== "hidden") {
      e.preventDefault();
      commitLayout(removeSidebarRowSpacer(layout, zone, index));
      return;
    }
    if (!e.shiftKey) return;
    if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      commitLayout(moveSidebarRowToken(layout, zone, index, zone, index - 1));
    } else if (e.key === "ArrowRight" && index < layout[zone].length - 1) {
      e.preventDefault();
      commitLayout(moveSidebarRowToken(layout, zone, index, zone, index + 2));
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const zIdx = SIDEBAR_ROW_ZONES.indexOf(zone);
      const nextZone = SIDEBAR_ROW_ZONES[zIdx + (e.key === "ArrowDown" ? 1 : -1)];
      if (!nextZone) return;
      if (nextZone === "hidden" && token.id !== "spacer" && !SIDEBAR_ROW_ITEM_MAP[token.id].canHide) {
        return;
      }
      e.preventDefault();
      commitLayout(moveSidebarRowToken(layout, zone, index, nextZone, layout[nextZone].length));
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label="Sidebar thread rows"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      className="vi-row-layout-modal"
    >
      <div className="flex flex-col max-h-[90dvh]">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-3 border-b border-[var(--border)]">
          <div>
            <h2 className="text-[16px] font-semibold text-[var(--text-strong)]">
              Sidebar thread rows
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
              Choose what each thread row shows, and where.
            </p>
          </div>
          <button
            type="button"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            aria-label="Close sidebar thread rows"
            onClick={close}
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-5">
          {/* Preview Section */}
          <section aria-label="Preview">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <span className="text-[12px] font-medium text-[var(--text-secondary)]">Preview</span>
              <div className="flex items-center gap-1.5">
                <div
                  role="group"
                  aria-label="Preview environment count"
                  className="inline-flex items-center rounded-lg bg-[var(--bg-elevated)] border border-[var(--border)] p-0.5 text-[11.5px]"
                >
                  <button
                    type="button"
                    aria-pressed={envPreviewMode === "one"}
                    onClick={() => setEnvPreviewMode("one")}
                    className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                      envPreviewMode === "one"
                        ? "bg-[var(--bg-active)] text-[var(--text-strong)] font-medium"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    One environment
                  </button>
                  <button
                    type="button"
                    aria-pressed={envPreviewMode === "multiple"}
                    onClick={() => setEnvPreviewMode("multiple")}
                    className={`px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                      envPreviewMode === "multiple"
                        ? "bg-[var(--bg-active)] text-[var(--text-strong)] font-medium"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    Multiple environments
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewSeed((s) => s + 1)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border)] text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                >
                  <Shuffle size={12} />
                  <span>Randomize</span>
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-app)] p-3 flex justify-center">
              <div className="w-[300px] max-w-full rounded-xl border border-[var(--border)] bg-[var(--bg-sidebar)] p-2 space-y-1 max-h-[250px] overflow-y-auto">
                {previewThreads.map((sample, idx) => (
                  <div
                    key={sample.id}
                    className={`rounded-lg px-2.5 py-2 ${
                      idx === 0
                        ? "bg-[var(--bg-elevated)]"
                        : "hover:bg-[var(--bg-hover)]/50"
                    }`}
                  >
                    <SidebarThreadRowContent
                      layout={layout}
                      data={sample.data}
                      compactSpacing
                    />
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Layout Drag-and-Drop Editor */}
          <section aria-label="Layout editor">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <span className="text-[12px] text-[var(--text-secondary)]">
                <strong className="font-medium text-[var(--text-primary)]">Layout</strong>
                <span className="text-[var(--text-muted)]"> · drag items to move them</span>
              </span>
              <button
                type="button"
                onClick={() => commitLayout(addSidebarRowSpacer(layout, "bottom"))}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border)] text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-focus)] cursor-pointer transition-colors"
              >
                <Plus size={12} />
                <span>Spacer</span>
              </button>
            </div>

            <div className="space-y-2">
              {SIDEBAR_ROW_ZONES.map((zone) => {
                const tokens = layout[zone];
                const isHiddenZone = zone === "hidden";
                const validDrop = canDropIntoZone(dragPayload, zone);
                const isZoneEndTarget =
                  dropIndicator?.zone === zone && dropIndicator.index === tokens.length;

                return (
                  <div key={zone} className="flex items-stretch gap-3">
                    <div className="w-12 shrink-0 flex items-center text-[12px] text-[var(--text-muted)] select-none">
                      {ZONE_LABELS[zone]}
                    </div>
                    <div
                      data-layout-zone={zone}
                      onDragOver={(e) => {
                        if (!canDropIntoZone(dragRef.current, zone)) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        // Only set zone-end target when hovering the container itself (not over a child chip)
                        if (e.target === e.currentTarget) {
                          setDrop({ zone, index: tokens.length });
                        }
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                          if (dropRef.current?.zone === zone) setDrop(null);
                        }
                      }}
                      onDrop={(e) => {
                        const activeDrag = dragRef.current;
                        if (!activeDrag || !canDropIntoZone(activeDrag, zone)) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const target =
                          dropRef.current?.zone === zone
                            ? dropRef.current
                            : { zone, index: tokens.length };
                        executeDrop(activeDrag, target);
                      }}
                      className={`flex-1 min-h-[40px] flex flex-wrap items-center gap-1.5 px-2 py-1.5 rounded-lg border transition-colors ${
                        isHiddenZone ? "border-dashed" : "border-solid"
                      } ${
                        dragPayload && !validDrop
                          ? "border-[var(--border)]/50 bg-[var(--bg-app)]/40 opacity-60"
                          : isZoneEndTarget
                            ? "border-[var(--accent)] bg-[var(--accent-soft)]/50"
                            : "border-[var(--border)] bg-[var(--bg-app)]/70"
                      }`}
                    >
                      {tokens.length === 0 && (
                        <span className="text-[12px] text-[var(--text-muted)]/75 px-1 select-none pointer-events-none">
                          {isHiddenZone ? "Drop an item here to hide it." : "Empty line"}
                        </span>
                      )}
                      {tokens.map((token, idx) => {
                        const isDragging =
                          dragPayload?.zone === zone && dragPayload.index === idx;
                        const showBefore =
                          dropIndicator?.zone === zone && dropIndicator.index === idx;
                        const showAfter =
                          dropIndicator?.zone === zone &&
                          dropIndicator.index === idx + 1 &&
                          idx === tokens.length - 1;

                        const chipDragProps = {
                          draggable: true,
                          tabIndex: 0,
                          onKeyDown: (e: React.KeyboardEvent) =>
                            handleChipKeyDown(e, zone, idx, token),
                          onDragStart: (e: React.DragEvent) => {
                            e.stopPropagation();
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", `${zone}:${idx}:${token.id}`);
                            setDrag({ zone, index: idx, token });
                          },
                          onDragOver: (e: React.DragEvent) => {
                            if (!canDropIntoZone(dragRef.current, zone)) return;
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect = "move";
                            const rect = e.currentTarget.getBoundingClientRect();
                            const before = e.clientX < rect.left + rect.width / 2;
                            setDrop({ zone, index: before ? idx : idx + 1 });
                          },
                          onDrop: (e: React.DragEvent) => {
                            const activeDrag = dragRef.current;
                            if (!activeDrag || !canDropIntoZone(activeDrag, zone)) return;
                            e.preventDefault();
                            e.stopPropagation();
                            const rect = e.currentTarget.getBoundingClientRect();
                            const before = e.clientX < rect.left + rect.width / 2;
                            executeDrop(activeDrag, { zone, index: before ? idx : idx + 1 });
                          },
                          onDragEnd: () => {
                            setDrag(null);
                            setDrop(null);
                          },
                        };

                        if (token.id === "spacer") {
                          return (
                            <div
                              key={`spacer-${zone}-${idx}`}
                              data-layout-chip="spacer"
                              title="Spacer (drag to move, Shift+Arrows, or × to remove)"
                              {...chipDragProps}
                              className={`group/sp relative inline-flex items-center justify-center gap-1 min-w-[76px] flex-1 max-w-[140px] h-7 px-2 rounded-md border border-dashed border-[var(--border)] bg-[var(--bg-elevated)]/45 text-[11.5px] text-[var(--text-muted)] cursor-grab active:cursor-grabbing select-none hover:border-[var(--text-muted)] ${
                                isDragging ? "opacity-40" : ""
                              }`}
                            >
                              {showBefore && (
                                <span className="pointer-events-none absolute -left-1 top-0.5 bottom-0.5 w-0.5 rounded-full bg-[var(--accent)]" />
                              )}
                              {showAfter && (
                                <span className="pointer-events-none absolute -right-1 top-0.5 bottom-0.5 w-0.5 rounded-full bg-[var(--accent)]" />
                              )}
                              <span>space</span>
                              {zone !== "hidden" && (
                                <button
                                  type="button"
                                  aria-label="Remove spacer"
                                  title="Remove spacer"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    commitLayout(removeSidebarRowSpacer(layout, zone, idx));
                                  }}
                                  className="opacity-0 group-hover/sp:opacity-100 focus:opacity-100 p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  <X size={11} />
                                </button>
                              )}
                            </div>
                          );
                        }

                        const meta = SIDEBAR_ROW_ITEM_MAP[token.id];
                        return (
                          <div
                            key={token.id}
                            data-layout-chip={token.id}
                            title={`${meta.label} (drag to move, or Shift+Arrows)`}
                            {...chipDragProps}
                            className={`relative inline-flex items-center gap-1.5 h-7 px-2 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-primary)] cursor-grab active:cursor-grabbing select-none hover:border-[var(--border-focus)]/70 transition-colors ${
                              isDragging ? "opacity-40" : ""
                            }`}
                          >
                            {showBefore && (
                              <span className="pointer-events-none absolute -left-1 top-0.5 bottom-0.5 w-0.5 rounded-full bg-[var(--accent)]" />
                            )}
                            {showAfter && (
                              <span className="pointer-events-none absolute -right-1 top-0.5 bottom-0.5 w-0.5 rounded-full bg-[var(--accent)]" />
                            )}
                            {renderItemIcon(token.id)}
                            <span className="whitespace-nowrap">{meta.label}</span>
                            {meta.forms && (
                              <select
                                aria-label={`${meta.label} display format`}
                                value={token.form ?? meta.defaultForm}
                                draggable={false}
                                onPointerDown={(e) => e.stopPropagation()}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => {
                                  commitLayout(
                                    setSidebarRowItemForm(
                                      layout,
                                      token.id as SidebarRowItemId,
                                      e.target.value as SidebarRowForm,
                                    ),
                                  );
                                }}
                                className="ml-0.5 pl-1 pr-0.5 py-0 h-5 rounded bg-[var(--bg-panel)] border border-[var(--border)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                {meta.forms.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <p className="mt-2.5 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              A thread&apos;s status, such as Working or Done, shows in place of its time. With the
              time hidden, the status stays at the end of the top line.
            </p>
          </section>

          {/* Row height Section */}
          <section aria-label="Row height">
            <div className="text-[12px] font-medium text-[var(--text-secondary)] mb-2.5">
              Row height
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                role="radio"
                aria-checked={!sameHeight}
                onClick={() => commitLayout(setSidebarRowHeightMode(layout, "fit"))}
                className={`flex items-center gap-3.5 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  !sameHeight
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]/35"
                    : "border-[var(--border)] bg-[var(--bg-app)]/60 hover:bg-[var(--bg-hover)]/50"
                }`}
              >
                <div className="w-[74px] shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg-sidebar)] p-1.5 space-y-1.5">
                  <div className="space-y-1 pb-1 border-b border-[var(--border)]/70">
                    <div className="h-1.5 w-8 rounded-full bg-[var(--text-muted)]/40" />
                    <div className="h-1.5 w-12 rounded-full bg-[var(--text-primary)]/75" />
                    <div className="h-1.5 w-10 rounded-full bg-[var(--text-muted)]/35" />
                  </div>
                  <div className="space-y-1">
                    <div className="h-1.5 w-7 rounded-full bg-[var(--text-muted)]/40" />
                    <div className="h-1.5 w-11 rounded-full bg-[var(--text-primary)]/75" />
                  </div>
                </div>
                <span className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-primary)]">
                  <span
                    className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                      !sameHeight ? "border-[var(--accent)]" : "border-[var(--text-muted)]"
                    }`}
                  >
                    {!sameHeight && <span className="w-2 h-2 rounded-full bg-[var(--accent)]" />}
                  </span>
                  <span>Fit each thread</span>
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={sameHeight}
                onClick={() => commitLayout(setSidebarRowHeightMode(layout, "same"))}
                className={`flex items-center gap-3.5 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  sameHeight
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]/35"
                    : "border-[var(--border)] bg-[var(--bg-app)]/60 hover:bg-[var(--bg-hover)]/50"
                }`}
              >
                <div className="w-[74px] shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg-sidebar)] p-1.5 space-y-1.5">
                  <div className="space-y-1 pb-1 border-b border-[var(--border)]/70">
                    <div className="h-1.5 w-8 rounded-full bg-[var(--text-muted)]/40" />
                    <div className="h-1.5 w-12 rounded-full bg-[var(--text-primary)]/75" />
                    <div className="h-1.5 w-10 rounded-full bg-[var(--text-muted)]/35" />
                  </div>
                  <div className="space-y-1">
                    <div className="h-1.5 w-7 rounded-full bg-[var(--text-muted)]/40" />
                    <div className="h-1.5 w-11 rounded-full bg-[var(--text-primary)]/75" />
                    <div className="h-1.5 w-9 rounded-full bg-transparent" />
                  </div>
                </div>
                <span className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-primary)]">
                  <span
                    className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                      sameHeight ? "border-[var(--accent)]" : "border-[var(--text-muted)]"
                    }`}
                  >
                    {sameHeight && <span className="w-2 h-2 rounded-full bg-[var(--accent)]" />}
                  </span>
                  <span>Same height</span>
                </span>
              </button>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--border)]">
          <button
            type="button"
            disabled={isDefault}
            onClick={() => commitLayout(STOCK_SIDEBAR_ROW_LAYOUT)}
            className="px-3.5 py-1.5 rounded-lg text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45 disabled:hover:bg-transparent cursor-pointer transition-colors"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={close}
            className="px-4 py-1.5 rounded-lg text-[13px] font-medium bg-[var(--accent)] text-[var(--bg-app)] hover:brightness-110 cursor-pointer transition-all"
          >
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
};
