import { suggestionRunId, usePromptSuggestion } from "../state/promptSuggestion";
import { QuestionPanel } from "./QuestionPanel";
import { InlineComposerEditor, type ComposerEditorElement } from "./InlineComposerEditor";
import { emptyDraft, readThreadDraft, saveThreadDraft, useComposerDraft } from "../state/composerDrafts";
import {
  formatInlineImageRef,
  removeInlineImageRefsForId,
  toImageContextId,
} from "../state/composerInlineImages";
import {
  buildReviewCommentContext,
  clearComments as clearReviewComments,
  getComments as getReviewComments,
  removeComment as removeReviewComment,
  subscribe as subscribeReviewComments,
  type DraftReviewComment,
} from "../state/reviewComments";
import {
  armFreshSession,
  detectComposerTrigger,
  disarmFreshSession,
  isClearComposerCommand,
  isCompactComposerCommand,
  isForkComposerCommand,
  isFreshSessionArmed,
  isModelComposerCommand,
  isSecretComposerCommand,
  isSkillReloadCommand,
  isUsageLimitsCommand,
  parseCodexFeedbackCommand,
  parseSideChatCommand,
  pastedSecretReference,
  searchProviderSkills,
  searchSlashCommandItems,
  subscribeFreshSession,
  type ComposerTrigger,
  type ProviderSkillEntry,
  type ProviderSlashCommandEntry,
  type SlashCommandItem,
} from "../state/composerTriggers";
import {
  getStashEntries,
  mergePromptWithStash,
  popStashEntry,
  removeStashEntry,
  stashEntry,
  subscribePromptStash,
  type PromptStashAttachment,
} from "../state/promptStash";
import type { PendingUserInputView } from "../state/store";
import { AudioNote, Wave } from "./AudioNote";
import { rawAudioChoice, devicePreferences, useDevicePreferences } from "../state/preferences";
import { PermissionMenu } from "./PermissionMenu";
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  BookmarkPlus,
  Brain,
  Check,
  CircleDashed,
  ClipboardList,
  FileText,
  Film,
  FolderPlus,
  GitBranch,
  GitFork,
  KeyRound,
  Laptop,
  MessageSquareCode,
  SquarePen,
  Search,
  Pencil,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  Mic,
  Paperclip,
  Pin,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  SquareDashed,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import type {
  ChatAttachmentInput,
  QueuedMessageView,
  ProjectShell,
  RuntimeMode,
  ThreadProjection,
  ThreadShell,
  TurnItem,
  TurnItemAttachment,
} from "../protocol/types";
import { LATEST_ROW, deriveThreadExecution, workspaceStore } from "../state/store";
import {
  PcmVoiceRecorder, recordingAttachment,
  isBrowserSpeechAvailable,
  startBrowserSpeech,
  type BrowserSpeechHandle,
} from "../protocol/voice";
import type { VimMode } from "../vim/types";
import { ThreadToolbar, SidebarToggle } from "./ThreadToolbar";
import { TranscriptFind, type FindHandle } from "./TranscriptFind";
import { ThreadContextRail } from "./ThreadContextRail";
import { TurnItemCard, isTextEditableElement } from "./TurnItemCard";
import { ProviderGlyph } from "./ProviderGlyph";
import { ImageLightbox, type LightboxImage } from "./RichMarkdown";
import { buildTranscriptRows, formatWorkDuration, type TranscriptRow, type WorkGroup } from "./transcriptRows";
import { getProjectMonogram, isScratchProject, resolveModelDisplay } from "../utils/display";

export interface TranscriptNavigation {
  rows: readonly TranscriptRow[];
  execution: ReturnType<typeof deriveThreadExecution>;
}

interface ThreadPaneProps {
  readonly navigationRef: React.RefObject<TranscriptNavigation | null>;
  readonly paneId: "primary" | "secondary";
  readonly thread: ThreadShell | null;
  readonly project?: ProjectShell | null;
  readonly projection: ThreadProjection | null;
  readonly active: boolean;
  readonly vimMode: VimMode;
  readonly selectedIndex: number;
  readonly expandedItems: Readonly<Record<string, boolean>>;
  readonly isSplit: boolean;
  readonly isLeftmostHeader?: boolean;
  readonly isRightmostHeader?: boolean;
  readonly contextRailOpen?: boolean;
  readonly hostname?: string;
  readonly availableEditors?: ReadonlyArray<string>;
  readonly familyCandidates?: ReadonlyArray<ThreadShell>;
  readonly secondaryThreadId?: string | null;
  readonly findRef?: React.RefObject<FindHandle | null>;
  readonly composerInputRef?: React.RefObject<ComposerEditorElement | null>;
}

let attachmentSequence = 0;
const EMPTY_ITEMS: ReadonlyArray<TurnItem> = [];
const PERSISTED_IMAGE_MIME_RE = /^image\/(gif|jpeg|png|webp)$/i;
const MAX_PERSISTED_IMAGE_BYTES = 10 * 1024 * 1024;
const SETTLED_ROW_STYLE: React.CSSProperties = {
  contentVisibility: "auto",
  containIntrinsicSize: "auto 96px",
};
const modes: RuntimeMode[] = [
  "full-access",
  "auto",
  "auto-accept-edits",
  "approval-required",
];
const pill =
  "rounded-full border border-[var(--border)] px-2 py-1 flex items-center gap-1 hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]";

function formatFileBytes(bytes?: number): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function reviewCommentBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function formatReviewCommentRange(comment: DraftReviewComment): string {
  const start = Math.min(comment.startLine, comment.endLine);
  const end = Math.max(comment.startLine, comment.endLine);
  const base = start === end ? `${start}` : `${start}-${end}`;
  return comment.side === "old" ? `${base} (old)` : base;
}

function formatStashTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function toStashAttachments(items: readonly ChatAttachmentInput[]): PromptStashAttachment[] {
  return items.map((a) => ({
    ...(a.id ? { id: a.id } : {}),
    name: a.name,
    mimeType: a.mimeType,
    ...(typeof a.sizeBytes === "number" ? { sizeBytes: a.sizeBytes } : {}),
    ...(a.dataUrl ? { dataUrl: a.dataUrl } : {}),
  }));
}

function fromStashAttachments(items: readonly PromptStashAttachment[]): ChatAttachmentInput[] {
  return items.map((a) => ({
    id: a.id ?? (crypto.randomUUID?.() ?? String(++attachmentSequence)),
    name: a.name,
    mimeType: a.mimeType,
    ...(typeof a.sizeBytes === "number" ? { sizeBytes: a.sizeBytes } : {}),
    ...(a.dataUrl ? { dataUrl: a.dataUrl } : {}),
  }));
}

type TriggerMenuItem =
  | { readonly kind: "skill"; readonly id: string; readonly skill: ProviderSkillEntry }
  | { readonly kind: "file"; readonly id: string; readonly path: string }
  | { readonly kind: "slash"; readonly id: string; readonly command: SlashCommandItem };

function isSupportedPersistedImage(file: File): boolean {
  return PERSISTED_IMAGE_MIME_RE.test(file.type) && file.size <= MAX_PERSISTED_IMAGE_BYTES;
}

const blobUrlRefCounts = new Map<string, number>();
const draftOwnedBlobUrls = new Map<string, Set<string>>();

function retainBlobUrl(url: string | undefined): void {
  if (!url?.startsWith("blob:")) return;
  blobUrlRefCounts.set(url, (blobUrlRefCounts.get(url) ?? 0) + 1);
}

function releaseBlobUrl(url: string | undefined): void {
  if (!url?.startsWith("blob:")) return;
  const count = blobUrlRefCounts.get(url);
  if (count === undefined) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
    return;
  }
  if (count <= 1) {
    blobUrlRefCounts.delete(url);
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  } else {
    blobUrlRefCounts.set(url, count - 1);
  }
}

function retainDraftBlobUrl(draftKey: string, url: string | undefined): void {
  if (!url?.startsWith("blob:")) return;
  let set = draftOwnedBlobUrls.get(draftKey);
  if (!set) {
    set = new Set();
    draftOwnedBlobUrls.set(draftKey, set);
  }
  if (!set.has(url)) {
    set.add(url);
    retainBlobUrl(url);
  }
}

function releaseDraftBlobUrl(draftKey: string, url: string | undefined): void {
  if (!url?.startsWith("blob:")) return;
  const set = draftOwnedBlobUrls.get(draftKey);
  if (set?.delete(url)) {
    if (set.size === 0) draftOwnedBlobUrls.delete(draftKey);
    releaseBlobUrl(url);
  }
}

type WaveformListener = (chunk: number[]) => void;

const LiveWaveform = React.memo(function LiveWaveform({
  subscribe,
}: {
  subscribe: (listener: WaveformListener) => () => void;
}) {
  const [levels, setLevels] = useState<number[]>(() => Array(48).fill(0));
  useEffect(() => {
    setLevels(Array(48).fill(0));
    return subscribe((chunk) => {
      setLevels((prev) => [...prev, ...chunk].slice(-48));
    });
  }, [subscribe]);
  return (
    <div className="vi-live pointer-events-auto" role="status" aria-label="Recording · Escape to discard">
      <Wave levels={levels} />
    </div>
  );
});

function isVideoAttachment(a: TurnItemAttachment | ChatAttachmentInput): boolean {
  return Boolean(a.mimeType?.startsWith("video/"));
}

function isAudioAttachment(a: TurnItemAttachment | ChatAttachmentInput): boolean {
  return Boolean(a.mimeType?.startsWith("audio/"));
}

export const ThreadPane: React.FC<ThreadPaneProps> = (props) => {
  const connection = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().connection,
  );
  const envKey = connection.status === "connected"
    ? connection.mode + ":" + (connection.httpBaseUrl || connection.label)
    : connection.status;
  const draftKey = `${envKey}::${props.thread?.id ?? "none"}`;
  return <Pane key={draftKey} draftKey={draftKey} {...props} />;
};
const LiveElapsedLabel = React.memo(function LiveElapsedLabel({
  startedAtMs,
  verb,
  fallbackLabel,
}: {
  startedAtMs?: number | null;
  verb: WorkGroup["verb"];
  fallbackLabel: string;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (startedAtMs == null) return;
    const tick = () => {
      if (!document.hidden) setNowMs(Date.now());
    };
    const timer = setInterval(tick, 1000);
    const onVisibility = () => {
      if (!document.hidden) setNowMs(Date.now());
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [startedAtMs]);

  if (startedAtMs == null) return <>{fallbackLabel}</>;
  const rawDurationSec = nowMs >= startedAtMs ? Math.round((nowMs - startedAtMs) / 1000) : null;
  const durationSec = rawDurationSec !== null && rawDurationSec > 0 ? rawDurationSec : null;
  return <>{durationSec !== null ? `${verb} for ${formatWorkDuration(durationSec)}` : `${verb}…`}</>;
});

const LiveDurationTicker = React.memo(function LiveDurationTicker({
  startedAtMs,
}: {
  startedAtMs: number;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setNowMs(Date.now());
    };
    const timer = setInterval(tick, 1000);
    const onVisibility = () => {
      if (!document.hidden) setNowMs(Date.now());
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [startedAtMs]);
  const sec = Math.max(0, Math.round((nowMs - startedAtMs) / 1000));
  return <>{sec > 0 ? formatWorkDuration(sec) : "just now"}</>;
});

function HeroProjectSelector({
  thread,
  project,
}: {
  thread: ThreadShell;
  project: ProjectShell | null;
}) {
  const projects = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().projects,
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const scratch = isScratchProject(project);
  const projectMono = !scratch && project ? getProjectMonogram(project) : null;

  const sortedProjects = useMemo(() => {
    const real = projects.filter((p) => !isScratchProject(p) && !p.archivedAt);
    real.sort((a, b) => {
      const pa = a.pinnedAt ? 0 : 1;
      const pb = b.pinnedAt ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return a.title.localeCompare(b.title);
    });
    return real;
  }, [projects]);

  type Option =
    | { kind: "project"; project: ProjectShell }
    | { kind: "scratch" };

  const options = useMemo<Option[]>(() => {
    const q = query.trim().toLowerCase();
    const list: Option[] = sortedProjects
      .filter((p) => !q || p.title.toLowerCase().includes(q) || p.workspaceRoot.toLowerCase().includes(q))
      .map((p) => ({ kind: "project" as const, project: p }));
    if (!q || "no project".includes(q) || "scratch".includes(q)) {
      list.push({ kind: "scratch" });
    }
    return list;
  }, [sortedProjects, query]);

  useEffect(() => {
    setHighlight((h) => (options.length ? Math.min(h, options.length - 1) : 0));
  }, [options.length]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHighlight(0);
    requestAnimationFrame(() => searchRef.current?.focus());
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const move = async (destination: { type: "scratch" } | { type: "project"; projectId: string }) => {
    if (busy) return;
    if (destination.type === "scratch" && scratch) {
      setOpen(false);
      return;
    }
    if (destination.type === "project" && project?.id === destination.projectId) {
      setOpen(false);
      return;
    }
    setBusy(true);
    try {
      const res = await workspaceStore.moveThreadWorkspace(thread.id, destination);
      if (res.ok) {
        setOpen(false);
        triggerRef.current?.focus();
      } else if (res.error) {
        workspaceStore.pushToast(res.error, "error");
      }
    } finally {
      setBusy(false);
    }
  };

  const selectOption = (opt: Option | undefined) => {
    if (!opt) return;
    if (opt.kind === "scratch") void move({ type: "scratch" });
    else void move({ type: "project", projectId: opt.project.id });
  };

  return (
    <div ref={rootRef} className="mt-2.5 relative flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[13.5px]">
      {scratch ? (
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="text-[var(--text-secondary)] underline decoration-[var(--text-muted)]/60 underline-offset-4 hover:text-[var(--text-strong)] hover:decoration-[var(--accent)] rounded px-1 py-0.5 transition-colors cursor-pointer"
        >
          No project
        </button>
      ) : (
        <>
          <button
            ref={triggerRef}
            type="button"
            aria-haspopup="listbox"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)]/80 bg-[var(--bg-panel)]/80 px-2.5 py-1 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--accent)]/50 transition-colors cursor-pointer"
          >
            {projectMono && (
              <span
                className="inline-flex size-4 shrink-0 items-center justify-center rounded text-[9px] font-mono font-bold border"
                style={{
                  backgroundColor: projectMono.bg,
                  color: projectMono.fg,
                  borderColor: projectMono.border,
                }}
              >
                {projectMono.initials}
              </span>
            )}
            <span className="max-w-[220px] truncate">{project?.title}</span>
            <ChevronDown size={13} className="shrink-0 text-[var(--text-muted)]" />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void move({ type: "scratch" })}
            className="text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text-secondary)] hover:underline underline-offset-4 transition-colors cursor-pointer disabled:opacity-50"
          >
            or start without a project
          </button>
        </>
      )}

      {open && (
        <div
          role="dialog"
          aria-label="Choose project"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") {
              e.preventDefault();
              setOpen(false);
              triggerRef.current?.focus();
              return;
            }
            if (e.key === "ArrowDown" || (e.ctrlKey && e.key.toLowerCase() === "j")) {
              e.preventDefault();
              if (options.length) setHighlight((h) => (h + 1) % options.length);
              return;
            }
            if (e.key === "ArrowUp" || (e.ctrlKey && e.key.toLowerCase() === "k")) {
              e.preventDefault();
              if (options.length) setHighlight((h) => (h - 1 + options.length) % options.length);
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              selectOption(options[highlight]);
            }
          }}
          className="absolute left-1/2 -translate-x-1/2 top-full mt-2 w-[310px] max-w-[90vw] rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/95 backdrop-blur-xl shadow-2xl z-30 overflow-hidden text-left"
        >
          <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
            <Search size={14} className="shrink-0 text-[var(--text-muted)]" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlight(0);
              }}
              placeholder="Search projects..."
              aria-label="Search projects"
              className="w-full bg-transparent text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
          </div>
          <div role="listbox" className="max-h-60 overflow-y-auto p-1">
            {options.length === 0 ? (
              <div className="px-3 py-4 text-center text-[12px] text-[var(--text-muted)]">
                No matching projects
              </div>
            ) : (
              options.map((opt, idx) => {
                const activeOpt = idx === highlight;
                if (opt.kind === "scratch") {
                  return (
                    <button
                      key="__scratch__"
                      role="option"
                      type="button"
                      aria-selected={scratch}
                      disabled={busy}
                      onMouseEnter={() => setHighlight(idx)}
                      onClick={() => selectOption(opt)}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition-colors cursor-pointer ${
                        activeOpt
                          ? "bg-[var(--bg-hover)] text-[var(--text-strong)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span className="inline-flex size-5 shrink-0 items-center justify-center rounded border border-dashed border-[var(--border)] text-[var(--text-muted)]">
                        <SquareDashed size={12} />
                      </span>
                      <span className="truncate">No project</span>
                      {scratch && <Check size={14} className="ml-auto shrink-0 text-[var(--accent)]" />}
                    </button>
                  );
                }
                const p = opt.project;
                const mono = getProjectMonogram(p);
                const isCurrent = !scratch && project?.id === p.id;
                return (
                  <button
                    key={p.id}
                    role="option"
                    type="button"
                    aria-selected={isCurrent}
                    disabled={busy}
                    onMouseEnter={() => setHighlight(idx)}
                    onClick={() => selectOption(opt)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition-colors cursor-pointer ${
                      activeOpt
                        ? "bg-[var(--bg-hover)] text-[var(--text-strong)]"
                        : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span
                      className="inline-flex size-5 shrink-0 items-center justify-center rounded text-[10px] font-mono font-bold border"
                      style={{
                        backgroundColor: mono.bg,
                        color: mono.fg,
                        borderColor: mono.border,
                      }}
                    >
                      {mono.initials}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{p.title}</span>
                    {p.pinnedAt && <Pin size={11} className="shrink-0 text-[var(--text-muted)]" />}
                    {isCurrent && <Check size={14} className="shrink-0 text-[var(--accent)]" />}
                  </button>
                );
              })
            )}
          </div>
          <div className="border-t border-[var(--border)] p-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                workspaceStore.setActiveModal("add-project", thread.id);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-strong)] transition-colors cursor-pointer"
            >
              <FolderPlus size={14} className="shrink-0" />
              <span>Add project</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const WorkGroupRow = React.memo(function WorkGroupRow({
  id,
  group,
  expanded,
  selected,
  rowIndex,
  settled,
  onSelectWorkGroup,
}: {
  id: string;
  group: WorkGroup;
  expanded: boolean;
  selected: boolean;
  rowIndex: number;
  settled: boolean;
  onSelectWorkGroup: (rowIndex: number, rowId: string, expandable: boolean) => void;
}) {
  const expandable = group.items.length > 0;
  return (
    <div
      data-nav-row={rowIndex}
      data-item-id={id}
      data-live-workgroup={group.isRunning ? "true" : undefined}
      style={settled ? SETTLED_ROW_STYLE : undefined}
    >
      <div
        onClick={() => onSelectWorkGroup(rowIndex, id, expandable)}
        className={`group select-none ${expandable ? "cursor-pointer" : "cursor-default"} rounded-md px-2 pt-1.5 pb-2 border-b border-[var(--border)]/80 transition-colors ${
          selected
            ? "ring-1 ring-[var(--border-focus)] bg-[var(--accent-soft)]/30"
            : expandable
              ? "hover:bg-[var(--bg-hover)]/35"
              : ""
        }`}
      >
        <div className="flex items-center gap-1.5 text-[13px] text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]">
          <span className={group.isRunning ? "text-[var(--text-secondary)] tabular-nums" : "tabular-nums"}>
            {group.isRunning ? (
              <LiveElapsedLabel
                startedAtMs={group.liveStartedAtMs}
                verb={group.verb}
                fallbackLabel={group.label}
              />
            ) : (
              group.label
            )}
          </span>
          {expandable &&
            (expanded ? (
              <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-75" />
            ))}
          {group.timeLabel && (
            <span className="ml-auto font-mono text-[11px] text-[var(--text-muted)]/85 shrink-0">
              {group.timeLabel}
            </span>
          )}
        </div>
      </div>
      {!expanded && group.isRunning && group.livePreviews.length > 0 && (
        <div className="mt-2 space-y-1.5 px-2">
          {group.livePreviews.map((line, lineIdx) => (
            <div
              key={`${line.kind}-${lineIdx}`}
              data-live-preview={line.kind}
              className={`flex items-center gap-2 text-[13px] ${
                line.kind === "thinking"
                  ? "text-[var(--text-muted)] motion-safe:animate-pulse"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              {line.kind === "reasoning" || line.kind === "thinking" ? (
                <Brain size={14} className="shrink-0 opacity-80" />
              ) : (
                <Terminal size={14} className="shrink-0 opacity-80" />
              )}
              <span className="truncate">{line.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});

const TranscriptItemRow = React.memo(function TranscriptItemRow({
  item,
  checkpoint,
  timestampFormat,
  nowMs,
  compact,
  selected,
  expanded,
  rowIndex,
  threadId,
  cwd,
  settled,
  onSelectRow,
  onToggleExpandItem,
  onOpenThread,
  onApprove,
  onRollbackCheckpoint,
  onImplementPlanItem,
}: {
  item: TurnItem;
  checkpoint?: import("../protocol/types").CheckpointTurnItem;
  timestampFormat?: "locale" | "12-hour" | "24-hour";
  nowMs?: number;
  compact: boolean;
  selected: boolean;
  expanded: boolean;
  rowIndex: number;
  threadId: string;
  cwd: string;
  settled: boolean;
  onSelectRow: (rowIndex: number) => void;
  onToggleExpandItem: (itemId: string) => void;
  onOpenThread: (id: string, split?: boolean) => void;
  onApprove: (requestId: string, decision: import("../protocol/types").ApprovalDecision, feedback?: string) => void;
  onRollbackCheckpoint: (scopeId: string, checkpointId: string) => void;
  onImplementPlanItem: (item: TurnItem) => void | Promise<unknown>;
}) {
  const handleSelect = useCallback(() => onSelectRow(rowIndex), [onSelectRow, rowIndex]);
  const handleToggleExpand = useCallback(() => onToggleExpandItem(item.id), [onToggleExpandItem, item.id]);
  const handleImplementPlan = useCallback(() => onImplementPlanItem(item), [onImplementPlanItem, item]);
  return (
    <div
      data-nav-row={rowIndex}
      className={compact ? "pl-1 -mt-1" : undefined}
      style={settled ? SETTLED_ROW_STYLE : undefined}
    >
      <TurnItemCard
        item={item}
        checkpoint={checkpoint}
        timestampFormat={timestampFormat}
        nowMs={nowMs}
        compact={compact}
        selected={selected}
        expanded={expanded}
        onSelect={handleSelect}
        onToggleExpand={handleToggleExpand}
        threadId={threadId}
        cwd={cwd}
        onOpenThread={onOpenThread}
        onApprove={onApprove}
        onRollbackCheckpoint={onRollbackCheckpoint}
        onImplementPlan={handleImplementPlan}
      />
    </div>
  );
});

const Pane: React.FC<ThreadPaneProps & { draftKey: string }> = ({
  draftKey,
  paneId,
  thread,
  project = null,
  projection,
  active,
  vimMode,
  selectedIndex,
  expandedItems,
  isSplit,
  isLeftmostHeader = false,
  isRightmostHeader = false,
  contextRailOpen = false,
  hostname,
  availableEditors,
  familyCandidates = [],
  secondaryThreadId = null,
  findRef,
  navigationRef,
  composerInputRef,
}) => {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [paneWidth, setPaneWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280,
  );
  useLayoutEffect(() => {
    const w = sectionRef.current?.clientWidth;
    if (typeof w === "number" && w > 0) setPaneWidth(w);
  }, [thread?.id]);
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (typeof w === "number" && w > 0) setPaneWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [thread?.id]);
  const [drawer, setDrawer] = useState(false);
  const compactDetails = paneWidth < 760;
  const showContextRail = paneId === "primary" && (compactDetails ? drawer : contextRailOpen);
  useEffect(() => {
    if (!compactDetails) setDrawer(false);
    if (!drawer || !compactDetails) return;
    const exit = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || workspaceStore.getState().activeModal) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest('input,textarea,select,[role="menu"],[role="dialog"],[aria-modal="true"]'))
      ) {
        return;
      }
      setDrawer(false);
      e.stopPropagation();
    };
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [drawer, compactDetails]);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const localInputRef = useRef<ComposerEditorElement | null>(null);
  const textareaRef = composerInputRef ?? localInputRef;
  const threadId = thread?.id ?? "";
  const cwd = workspaceStore.getThreadCwd(thread?.id ?? null);

  const items = projection?.items ?? EMPTY_ITEMS;
  const execution = useMemo(
    () => deriveThreadExecution(thread, projection),
    [thread, projection],
  );
  const running = execution.isWorking;
  const suggestionRun = useMemo(
    () => running || execution.isWaiting ? null : suggestionRunId(thread, projection),
    [running, execution.isWaiting, thread, projection],
  );
  const pendingRequestIds = useMemo(
    () =>
      projection?.runtimeRequests
        ? new Set(
            [...execution.pendingApprovals, ...execution.pendingUserInputs].map(
              (r) => r.requestId,
            ),
          )
        : undefined,
    [projection?.runtimeRequests, execution.pendingApprovals, execution.pendingUserInputs],
  );
  const preferences = useDevicePreferences();
  const width = preferences.chatWidth === "full" ? "100%" : preferences.chatWidth === "wide" ? 1024 : 760;
  const activeRunId = execution.activeRun?.id ?? null;
  const activeRunStartedAt =
    execution.activeRun?.workStartedAt ??
    execution.activeRun?.startedAt ??
    execution.activeRun?.requestedAt ??
    thread?.activityRunStartedAt ??
    thread?.latestRunStartedAt ??
    thread?.latestRunRequestedAt ??
    null;
  const activeRunWaiting =
    thread?.status === "waiting" ||
    execution.pendingApprovals.length > 0 ||
    execution.pendingUserInputs.length > 0;
  const activeRunContext = useMemo(
    () =>
      running
        ? { running: true, waiting: activeRunWaiting, startedAt: activeRunStartedAt }
        : undefined,
    [running, activeRunWaiting, activeRunStartedAt],
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) setNowMs(Date.now());
    }, 60_000);
    const onVisibility = () => {
      if (!document.hidden) setNowMs(Date.now());
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  const rows = useMemo(
    () =>
      buildTranscriptRows(
        items,
        expandedItems,
        nowMs,
        pendingRequestIds,
        preferences.timestampFormat,
        activeRunContext,
      ),
    [items, expandedItems, nowMs, pendingRequestIds, preferences.timestampFormat, activeRunContext],
  );
  const isHeroEmpty =
    Boolean(projection) &&
    rows.length === 0 &&
    !execution.queuedMessages.length &&
    !execution.pendingApprovals.length &&
    !execution.latestRunError &&
    !execution.latestTerminalNotice &&
    !execution.isWaitingForBackground;
  // Keyboard actions must resolve exactly the rendered rows, including live work and the queue.
  React.useImperativeHandle(navigationRef, () => ({ rows, execution }), [rows, execution]);
  const hasActiveInterruptRequest = useMemo(
    () =>
      execution.pendingStopRequest ||
      items.some(
        (it) =>
          it.type === "run_interrupt_request" &&
          (!activeRunId || !it.runId || it.runId === activeRunId) &&
          (it.status === "running" || it.status === "waiting" || it.status === "pending"),
      ),
    [execution.pendingStopRequest, items, activeRunId],
  );
  const totalNavigableRows = rows.length + execution.queuedMessages.length;
  const clampedSelectedIndex =
    totalNavigableRows > 0 ? Math.min(selectedIndex, totalNavigableRows - 1) : -1;
  const selectedRowId =
    clampedSelectedIndex < 0
      ? null
      : clampedSelectedIndex < rows.length
        ? rows[clampedSelectedIndex]?.id ?? null
        : `queued:${execution.queuedMessages[clampedSelectedIndex - rows.length]?.runId ?? ""}`;

  const isNearBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const lastScrollHeightRef = useRef(0);
  const lastClientHeightRef = useRef(0);
  const programmaticScrollTopRef = useRef<number | null>(null);
  const [showLatest, setShowLatest] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollToBottom = useCallback((el: HTMLElement) => {
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
    lastScrollHeightRef.current = el.scrollHeight;
    lastClientHeightRef.current = el.clientHeight;
    programmaticScrollTopRef.current = el.scrollTop;
  }, []);
  const jumpToLatest = useCallback(() => {
    const el = scrollContainerRef.current;
    isNearBottomRef.current = true;
    if (el) scrollToBottom(el);
    setShowLatest(false);
    workspaceStore.setItemCursor(paneId, LATEST_ROW);
  }, [paneId, scrollToBottom]);
  React.useLayoutEffect(() => {
    isNearBottomRef.current = true;
    const el = scrollContainerRef.current;
    if (!el || !contentRef.current) return;
    scrollToBottom(el);
    setShowLatest(false);
    // Late media, folded work, streaming output and a resizing composer all change the scroll range.
    // Coalesce resize ticks into a single rAF pass to avoid synchronous layout thrashing.
    let rafId: number | null = null;
    const observer = new ResizeObserver(() => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (isNearBottomRef.current) {
          scrollToBottom(el);
          setShowLatest(false);
        } else {
          lastScrollHeightRef.current = el.scrollHeight;
          lastClientHeightRef.current = el.clientHeight;
          setShowLatest(el.scrollHeight - el.clientHeight - el.scrollTop > 80);
        }
      });
    });
    observer.observe(el);
    observer.observe(contentRef.current);
    return () => {
      observer.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [thread?.id, isHeroEmpty, scrollToBottom]);
  React.useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !isNearBottomRef.current) return;
    scrollToBottom(el);
    setShowLatest(false);
  }, [rows.length, execution.queuedMessages.length, items.length, running, thread?.id, scrollToBottom]);
  const previousIndex = useRef(selectedIndex);
  const previousRow = useRef(selectedRowId);
  // Keep the same prompt selected when a stream inserts rows ahead of the queue
  // or a fold above the selection changes size.
  React.useLayoutEffect(() => {
    const id = previousRow.current;
    previousRow.current = selectedRowId;
    if (!id || id === selectedRowId || selectedIndex === LATEST_ROW || previousIndex.current !== selectedIndex) return;
    const queueIndex = execution.queuedMessages.findIndex(q => "queued:" + q.runId === id);
    const index = queueIndex >= 0 ? rows.length + queueIndex : rows.findIndex(row => row.id === id);
    if (index >= 0) workspaceStore.setItemCursor(paneId, index);
  }, [paneId, selectedIndex, selectedRowId, rows, execution.queuedMessages]);
  React.useLayoutEffect(() => {
    const scroller = scrollContainerRef.current;
    const moved = previousIndex.current !== selectedIndex;
    previousIndex.current = selectedIndex;
    if (!scroller) return;
    if (active && moved && selectedRowId && selectedIndex !== LATEST_ROW) {
      if (clampedSelectedIndex >= totalNavigableRows - 1) {
        // Reaching the last row (including a live "Working for X" block + thinking stages)
        // reveals everything through the bottom and re-engages live auto-follow.
        isNearBottomRef.current = true;
        scrollToBottom(scroller);
        setShowLatest(false);
      } else {
        scroller.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(selectedRowId)}"]`)
          ?.scrollIntoView({ block: "nearest" });
        programmaticScrollTopRef.current = null;
        lastScrollTopRef.current = scroller.scrollTop;
        lastScrollHeightRef.current = scroller.scrollHeight;
        lastClientHeightRef.current = scroller.clientHeight;
        const distance = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
        isNearBottomRef.current = distance <= 24;
        setShowLatest(!isNearBottomRef.current && distance > 80);
      }
    } else if (moved && selectedIndex === LATEST_ROW) {
      isNearBottomRef.current = true;
      scrollToBottom(scroller);
      setShowLatest(false);
    }
  }, [active, selectedIndex, selectedRowId, clampedSelectedIndex, totalNavigableRows, scrollToBottom]);

  const handleSelectWorkGroup = useCallback(
    (rowIdx: number, rowId: string, expandable: boolean) => {
      workspaceStore.setActivePane(paneId);
      workspaceStore.setItemCursor(paneId, rowIdx);
      if (expandable) workspaceStore.toggleItemExpanded(rowId);
    },
    [paneId],
  );
  const handleSelectRow = useCallback(
    (rowIdx: number) => {
      workspaceStore.setActivePane(paneId);
      workspaceStore.setItemCursor(paneId, rowIdx);
    },
    [paneId],
  );
  const handleToggleExpandItem = useCallback((itemId: string) => {
    workspaceStore.toggleItemExpanded(itemId);
  }, []);
  const handleOpenThread = useCallback((id: string, split?: boolean) => {
    workspaceStore.openThread(id, { focus: true, split });
  }, []);
  const handleApprove = useCallback(
    (requestId: string, decision: import("../protocol/types").ApprovalDecision, feedback?: string) => {
      if (!threadId) return;
      void workspaceStore.respondToRequest(threadId, requestId, decision, feedback);
    },
    [threadId],
  );
  const handleRollbackCheckpoint = useCallback(
    (scope: string, id: string) => {
      if (!threadId) return;
      void workspaceStore.rollbackCheckpoint(threadId, scope, id);
    },
    [threadId],
  );
  const handleImplementPlanItem = useCallback(
    async (item: TurnItem) => {
      if (!threadId) return;
      const currentProjection = workspaceStore.getState().projections[threadId];
      const planId =
        (item.type === "proposed_plan" && item.planId) ||
        currentProjection?.plans?.findLast((plan) => plan.markdown != null)?.id;
      // The store wrapper swallows update failures. Only send after success.
      const backend = workspaceStore.getBackend();
      if (!backend) return;
      try {
        await backend.updateThread(threadId, { type: "interactionMode", mode: "default" });
      } catch (error) {
        workspaceStore.pushToast(`Could not switch interaction mode: ${String(error)}`, "error");
        return;
      }
      await workspaceStore.sendMessage(
        threadId,
        "Proceed with implementing the proposed plan.",
        { sourcePlanRef: planId ? { threadId, planId } : undefined },
      );
    },
    [threadId],
  );
  const handleReorderQueued = useCallback(
    (runId: string, beforeRunId: string | null) => {
      if (!threadId) return;
      void workspaceStore.reorderQueuedRun(threadId, runId, beforeRunId);
    },
    [threadId],
  );

  const showSidebarButton = paneId === "primary" && isLeftmostHeader;
  const headerInsetClasses = `${isLeftmostHeader ? "vi-desktop-left-inset" : ""} ${isRightmostHeader ? "vi-desktop-right-inset" : ""}`;
  const sidebarOpen = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().sidebarOpen,
  );
  const inspectorOpen = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().inspectorOpen,
  );
  const edgeHint = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().edgeHint,
  );
  const isMultiPane = isSplit || sidebarOpen || inspectorOpen;
  const [pulseEdge, setPulseEdge] = useState<string | null>(null);
  useEffect(() => {
    if (!active || !edgeHint) return;
    setPulseEdge(edgeHint.side);
    const timer = setTimeout(() => setPulseEdge(null), 160);
    return () => clearTimeout(timer);
  }, [active, edgeHint?.nonce, edgeHint?.side]);

  const waitingStartedAtMs = useMemo(() => {
    if (!execution.isWaitingForBackground) return null;
    const raw =
      thread?.activityRunStartedAt ??
      thread?.latestRunStartedAt ??
      thread?.latestRunRequestedAt ??
      thread?.updatedAt;
    if (!raw) return Date.now();
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : Date.now();
  }, [
    execution.isWaitingForBackground,
    thread?.activityRunStartedAt,
    thread?.latestRunStartedAt,
    thread?.latestRunRequestedAt,
    thread?.updatedAt,
  ]);

  const isScratch = isScratchProject(project);
  const providersForHero = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().serverConfig?.providers,
  );
  const heroProviderId =
    thread?.modelSelection?.instanceId ?? thread?.providerInstanceId ?? thread?.modelSelection?.provider;
  const heroProvider =
    providersForHero?.find((p) => p.instanceId === heroProviderId) ??
    providersForHero?.find((p) => heroProviderId && p.driverKind === heroProviderId);
  const heroSupported = heroProvider?.supportedRuntimeModes;
  const heroModes = heroSupported ? modes.filter((mode) => heroSupported.includes(mode)) : modes;
  const heroCurrentMode = heroModes.length === 1 ? heroModes[0] : thread?.runtimeMode;

  if (!thread) {
    return (
      <section
        data-pane={paneId}
        data-active={active ? "true" : "false"}
        data-multi-pane={isMultiPane ? "true" : "false"}
        data-edge-hit={active && pulseEdge ? pulseEdge : undefined}
        onClickCapture={() => workspaceStore.setActivePane(paneId)}
        className={`flex-1 min-w-0 flex flex-col bg-[var(--bg-app)] ${
          isSplit && paneId === "primary" ? "border-r border-[var(--border)]" : ""
        }`}
      >
        <header
          className={`h-[52px] px-3 flex items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-sidebar)] shrink-0 vi-drag-region ${headerInsetClasses}`}
        >
          {showSidebarButton && <SidebarToggle />}
          <span className="text-sm font-semibold text-[var(--text-strong)]">vi3code</span>
        </header>
        <div className="flex-1 flex flex-col items-center justify-center p-6">
          <div className="w-full max-w-[340px] space-y-2.5 text-center">
            <div className="mx-auto mb-3 inline-flex size-11 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] text-[var(--accent)] shadow-sm">
              <Sparkles size={20} />
            </div>
            <h2 className="text-[22px] font-semibold tracking-tight text-[var(--text-strong)]">
              Start a conversation
            </h2>
            <p className="pb-3 text-[13px] text-[var(--text-muted)]">
              Open a new thread or jump straight into an existing one.
            </p>
            <button type="button" className="vi-start shadow-sm" onClick={() => workspaceStore.setActiveModal("new-thread")}>
              <SquarePen size={16} className="text-[var(--accent)]" />New thread<kbd>Space n</kbd>
            </button>
            <button type="button" className="vi-start shadow-sm" onClick={() => workspaceStore.setActiveModal("fuzzy")}>
              <Search size={16} className="text-[var(--text-secondary)]" />Find a thread<kbd>Space Space</kbd>
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      ref={sectionRef}
      data-pane={paneId}
      data-active={active ? "true" : "false"}
      data-multi-pane={isMultiPane ? "true" : "false"}
      data-edge-hit={active && pulseEdge ? pulseEdge : undefined}
      onClickCapture={() => workspaceStore.setActivePane(paneId)}
      className={`flex-1 min-w-0 flex flex-col bg-[var(--bg-app)] transition-colors ${
        isSplit && paneId === "primary" ? "border-r border-[var(--border)]" : ""
      }`}
    >
      <ThreadToolbar thread={thread} project={project} width={paneWidth} primary={paneId === "primary"}
        active={active} split={isSplit} contextOpen={showContextRail}
        onToggleContext={() => compactDetails ? setDrawer(!drawer) : workspaceStore.toggleContextRail()}
        onFind={() => findRef?.current?.open()} showSidebarButton={showSidebarButton} inset={headerInsetClasses} />

      {/* Main Body: Centered Reading Column + Optional T3 Code Context Rail */}
      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        <div className="relative flex-1 min-w-0 flex flex-col overflow-hidden">
          <TranscriptFind paneId={paneId} scroller={scrollContainerRef} ref={findRef} />
          {isHeroEmpty ? (
            <div className="flex-1 overflow-y-auto flex flex-col items-center justify-center px-4 sm:px-6 pb-10">
              <div className="w-full max-w-[720px] flex flex-col items-center">
                <h2 className="text-center text-[26px] sm:text-[30px] font-semibold tracking-tight text-[var(--text-primary)] leading-tight">
                  {isScratch ? (
                    "What should we work on?"
                  ) : (
                    <>
                      What should we build in{" "}
                      <span className="text-[var(--text-strong)]">{project!.title}</span>?
                    </>
                  )}
                </h2>
                <HeroProjectSelector thread={thread} project={project} />
                <div className="mt-6 w-full">
                  <ThreadComposer
                    variant="hero"
                    suggestionRun={suggestionRun}
                    prompt={execution.pendingUserInputs[0]}
                    requests={projection?.runtimeRequests}
                    draftKey={draftKey}
                    paneId={paneId}
                    thread={thread}
                    cwd={cwd}
                    width={720}
                    active={active}
                    vimMode={vimMode}
                    running={running}
                    activeRunId={activeRunId}
                    activeRunStatus={execution.activeRun?.status as string | undefined}
                    hasInterruptibleRun={execution.interruptibleRun !== null}
                    pendingStopRequest={execution.pendingStopRequest}
                    hasActiveInterruptRequest={hasActiveInterruptRequest}
                    firstQueuedRunId={execution.queuedMessages[0]?.runId ?? null}
                    showLatest={false}
                    textareaRef={textareaRef}
                    scrollContainerRef={scrollContainerRef}
                    isNearBottomRef={isNearBottomRef}
                    scrollToBottom={scrollToBottom}
                    jumpToLatest={jumpToLatest}
                  />
                  <div className="mt-2.5 px-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      {thread.worktreePath ? (
                        <>
                          <GitFork size={13} className="shrink-0" />
                          <span>Worktree</span>
                        </>
                      ) : (
                        <>
                          <Laptop size={13} className="shrink-0" />
                          <span>Current checkout</span>
                        </>
                      )}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        title="Switch branch (Space G)"
                        onClick={() => workspaceStore.setActiveModal("git-branch")}
                        className="vi-tool text-[12px] text-[var(--text-secondary)]"
                      >
                        <GitBranch size={13} className="shrink-0" />
                        <span className="max-w-[160px] truncate">{thread.branch || "Branch"}</span>
                      </button>
                      <PermissionMenu modes={heroModes} current={heroCurrentMode} threadId={thread.id} />
                      <button
                        type="button"
                        className="vi-tool text-[12px]"
                        title="Toggle plan mode (Space p)"
                        aria-pressed={thread.interactionMode === "plan"}
                        onClick={() =>
                          void workspaceStore.updateThread(thread.id, {
                            type: "interactionMode",
                            mode: thread.interactionMode === "plan" ? "default" : "plan",
                          })
                        }
                      >
                        <ClipboardList size={13} />
                        <span>Plan</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Transcript Scroll Area — spans entire body beneath floating frosted composer */}
              <div
                ref={scrollContainerRef}
                onWheel={(e) => {
                  if (e.deltaY < 0) {
                    isNearBottomRef.current = false;
                    programmaticScrollTopRef.current = null;
                  }
                }}
                onScroll={({ currentTarget: el }) => {
                  const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
                  const heightChanged =
                    el.scrollHeight !== lastScrollHeightRef.current ||
                    el.clientHeight !== lastClientHeightRef.current;
                  const wasProgrammatic =
                    programmaticScrollTopRef.current !== null &&
                    Math.abs(el.scrollTop - programmaticScrollTopRef.current) <= 2;
                  const scrolledUp = el.scrollTop < lastScrollTopRef.current - 0.1;

                  programmaticScrollTopRef.current = null;
                  lastScrollTopRef.current = el.scrollTop;
                  lastScrollHeightRef.current = el.scrollHeight;
                  lastClientHeightRef.current = el.clientHeight;

                  if (distance <= 24) {
                    isNearBottomRef.current = true;
                    setShowLatest(false);
                    return;
                  }
                  if (!wasProgrammatic && scrolledUp) {
                    isNearBottomRef.current = false;
                    setShowLatest(distance > 80);
                    return;
                  }
                  if (isNearBottomRef.current && (wasProgrammatic || heightChanged || !scrolledUp)) {
                    scrollToBottom(el);
                    setShowLatest(false);
                    return;
                  }
                  isNearBottomRef.current = false;
                  setShowLatest(distance > 80);
                }}
                data-scroll-pane={paneId}
                className="flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none] px-4 sm:px-6 pt-5 pb-[188px]"
              >
                <div ref={contentRef} style={{ maxWidth: width }} className="mx-auto w-full space-y-3">
                  {!projection && rows.length === 0 ? (
                    <div className="pt-[12vh] text-center">
                      <p role="status" className="text-sm text-[var(--text-muted)]">Loading conversation…</p>
                    </div>
                  ) : (
                    rows.map((row, idx) => {
                      const isSelected = active && vimMode === "NORMAL" && idx === clampedSelectedIndex;
                      const isTail = idx >= rows.length - 2;
                      if (row.kind === "workgroup") {
                        const { group, expanded } = row;
                        const settled = !isSelected && !expanded && !group.isRunning && !isTail;
                        return (
                          <WorkGroupRow
                            key={row.id}
                            id={row.id}
                            group={group}
                            expanded={expanded}
                            selected={isSelected}
                            rowIndex={idx}
                            settled={settled}
                            onSelectWorkGroup={handleSelectWorkGroup}
                          />
                        );
                      }
                      const item = row.item;
                      const itemExpanded = Boolean(expandedItems[item.id]);
                      const isActiveItem =
                        item.status === "running" ||
                        item.status === "waiting" ||
                        ("streaming" in item && Boolean(item.streaming));
                      const settled = !isSelected && !itemExpanded && !isTail && !isActiveItem;
                      return (
                        <TranscriptItemRow
                          key={row.id}
                          item={item}
                          checkpoint={row.checkpoint}
                          timestampFormat={preferences.timestampFormat}
                          nowMs={nowMs}
                          compact={row.nested}
                          selected={isSelected}
                          expanded={itemExpanded}
                          rowIndex={idx}
                          threadId={thread.id}
                          cwd={cwd}
                          settled={settled}
                          onSelectRow={handleSelectRow}
                          onToggleExpandItem={handleToggleExpandItem}
                          onOpenThread={handleOpenThread}
                          onApprove={handleApprove}
                          onRollbackCheckpoint={handleRollbackCheckpoint}
                          onImplementPlanItem={handleImplementPlanItem}
                        />
                      );
                    })
                  )}
                  {execution.pendingApprovals.filter(a => !a.hasTurnItem).map(a => (
                    <div key={a.requestId} className="rounded-xl border border-[var(--amber)]/40 p-3 text-sm">
                      <p className="whitespace-pre-wrap break-words">{a.detail || a.reason || a.requestKind}</p>
                      {a.responseCapability === "not_resumable" ? (
                        <p className="mt-2 text-xs text-[var(--text-muted)]">This approval can no longer be resumed.</p>
                      ) : (
                        <div className="mt-2 flex flex-wrap gap-2 text-xs">
                          {([["accept", "Approve"], ["acceptForSession", "Allow Session"], ["decline", "Decline"]] as const)
                            .map(([decision, label]) => (
                              <button type="button" key={decision} className={pill}
                                onClick={() => void workspaceStore.respondToRequest(thread.id, a.requestId, decision)}>
                                {label}
                              </button>
                            ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {execution.latestRunError ? (
                    <div role="alert" className="rounded-xl border border-[var(--red)]/40 bg-[var(--red-soft)] p-3 text-sm whitespace-pre-wrap break-words text-[var(--red)]">
                      {execution.latestRunError}
                    </div>
                  ) : execution.latestTerminalNotice && (
                    <p className="px-2 text-xs text-[var(--text-muted)]">{execution.latestTerminalNotice}</p>
                  )}
                  {execution.isWaitingForBackground && !execution.isWorking && (
                    <div
                      data-waiting-background="true"
                      role="status"
                      className="flex items-center gap-2 rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg-panel)]/55 px-3 py-2 text-[12.5px] text-[var(--text-secondary)]"
                    >
                      <CircleDashed size={14} className="shrink-0 text-[var(--accent)] motion-safe:animate-[spin_6s_linear_infinite]" />
                      <span>
                        Waiting on {execution.pendingBackgroundCount}{" "}
                        {execution.pendingBackgroundCount === 1 ? "background task" : "background tasks"}
                      </span>
                      {waitingStartedAtMs !== null && (
                        <span className="ml-auto font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                          <LiveDurationTicker startedAtMs={waitingStartedAtMs} />
                        </span>
                      )}
                    </div>
                  )}
                  {execution.isHeldQueue && (
                    <div className="flex items-center justify-between rounded-lg bg-[var(--amber)]/10 px-3 py-2 text-xs text-[var(--amber)]">
                      Queue paused
                      <button type="button" className={pill} onClick={() => void workspaceStore.resumeQueue(thread.id)}>Resume</button>
                    </div>
                  )}
                  {execution.queuedMessages.map((qm, qIdx) => {
                    const navIdx = rows.length + qIdx;
                    return (
                      <QueuedBubble
                        key={qm.runId}
                        threadId={thread.id}
                        paneId={paneId}
                        active={active}
                        rowIndex={navIdx}
                        selected={active && vimMode === "NORMAL" && clampedSelectedIndex === navIdx}
                        qm={qm}
                        first={qIdx === 0}
                        index={qIdx}
                        total={execution.queuedMessages.length}
                        moveUpBeforeRunId={
                          qIdx > 0 ? execution.queuedMessages[qIdx - 1]!.runId : undefined
                        }
                        moveDownBeforeRunId={
                          qIdx < execution.queuedMessages.length - 1
                            ? (execution.queuedMessages[qIdx + 2]?.runId ?? null)
                            : undefined
                        }
                        onReorder={handleReorderQueued}
                      />
                    );
                  })}
                </div>
              </div>

              <ThreadComposer
                variant="floating"
                suggestionRun={suggestionRun}
                prompt={execution.pendingUserInputs[0]}
                requests={projection?.runtimeRequests}
                draftKey={draftKey}
                paneId={paneId}
                thread={thread}
                cwd={cwd}
                width={width}
                active={active}
                vimMode={vimMode}
                running={running}
                activeRunId={activeRunId}
                activeRunStatus={execution.activeRun?.status as string | undefined}
                hasInterruptibleRun={execution.interruptibleRun !== null}
                pendingStopRequest={execution.pendingStopRequest}
                hasActiveInterruptRequest={hasActiveInterruptRequest}
                firstQueuedRunId={execution.queuedMessages[0]?.runId ?? null}
                showLatest={showLatest}
                textareaRef={textareaRef}
                scrollContainerRef={scrollContainerRef}
                isNearBottomRef={isNearBottomRef}
                scrollToBottom={scrollToBottom}
                jumpToLatest={jumpToLatest}
              />
            </>
          )}
        </div>

        {showContextRail && (
          <div
            className={compactDetails ? "absolute inset-0 z-30 flex justify-end bg-black/30" : "flex shrink-0"}
            onClick={(e) => {
              if (compactDetails && e.target === e.currentTarget) setDrawer(false);
            }}
          >
            <ThreadContextRail key={thread.id}
              onDismiss={compactDetails ? () => setDrawer(false) : undefined}
              thread={thread}
              project={project}
              projection={projection}
              cwd={cwd}
              hostname={hostname}
              availableEditors={availableEditors}
              familyCandidates={familyCandidates}
              secondaryThreadId={secondaryThreadId}
            />
          </div>
        )}
      </div>
    </section>
  );
};

interface ThreadComposerProps {
  readonly variant?: "floating" | "hero";
  readonly suggestionRun: string | null;
  readonly prompt?: PendingUserInputView;
  readonly requests: ThreadProjection["runtimeRequests"];
  readonly draftKey: string;
  readonly paneId: "primary" | "secondary";
  readonly thread: ThreadShell;
  readonly cwd: string;
  readonly width: number | string;
  readonly active: boolean;
  readonly vimMode: VimMode;
  readonly running: boolean;
  readonly activeRunId: string | null;
  readonly activeRunStatus?: string;
  readonly hasInterruptibleRun: boolean;
  readonly pendingStopRequest: boolean;
  readonly hasActiveInterruptRequest: boolean;
  readonly firstQueuedRunId: string | null;
  readonly showLatest: boolean;
  readonly textareaRef: React.RefObject<ComposerEditorElement | null>;
  readonly scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  readonly isNearBottomRef: React.MutableRefObject<boolean>;
  readonly scrollToBottom: (el: HTMLElement) => void;
  readonly jumpToLatest: () => void;
}

const ThreadComposer = React.memo(function ThreadComposer({
  variant = "floating",
  suggestionRun,
  prompt,
  requests,
  draftKey,
  paneId,
  thread,
  cwd,
  width,
  active,
  vimMode,
  running,
  activeRunId,
  activeRunStatus,
  hasInterruptibleRun,
  pendingStopRequest,
  hasActiveInterruptRequest,
  firstQueuedRunId,
  showLatest,
  textareaRef,
  scrollContainerRef,
  isNearBottomRef,
  scrollToBottom,
  jumpToLatest,
}: ThreadComposerProps) {
  const isHero = variant === "hero";
  const preferences = useDevicePreferences();
  const { flow, readDraft, saveDraft } = useComposerDraft(draftKey, prompt, requests);
  const { draft, attachments, sending } = readDraft();
  const [readingIds, setReadingIds] = useState<ReadonlySet<string>>(() => new Set());
  const customAllowed = !flow || flow.question.allowCustomAnswer !== false;
  const setDraft = useCallback(
    (text: string) => {
      saveDraft({ ...readDraft(), draft: text });
    },
    [saveDraft, readDraft],
  );
  const setAttachments = useCallback(
    (update: (prev: ChatAttachmentInput[]) => ChatAttachmentInput[]) => {
      const current = readDraft();
      saveDraft({ ...current, attachments: update(current.attachments) });
    },
    [saveDraft, readDraft],
  );

  const readersRef = useRef<Map<string, FileReader>>(new Map());
  const paneRetainedBlobUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const activeUrls = new Set<string>();
    for (const a of attachments) {
      if (a.previewUrl?.startsWith("blob:")) activeUrls.add(a.previewUrl);
    }
    const retained = paneRetainedBlobUrlsRef.current;
    for (const url of activeUrls) {
      if (!retained.has(url)) {
        retainBlobUrl(url);
        retained.add(url);
      }
    }
    for (const url of Array.from(retained)) {
      if (!activeUrls.has(url)) {
        retained.delete(url);
        releaseBlobUrl(url);
      }
    }
  }, [attachments]);

  useEffect(() => {
    const readers = readersRef.current;
    const retained = paneRetainedBlobUrlsRef.current;
    return () => {
      for (const reader of readers.values()) {
        try {
          reader.abort();
        } catch {
          // ignore
        }
      }
      readers.clear();
      for (const url of retained) releaseBlobUrl(url);
      retained.clear();
    };
  }, []);

  const serverConfig = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().serverConfig,
  );
  const providers = serverConfig?.providers;
  const freshSessionArmed = useSyncExternalStore(
    subscribeFreshSession,
    () => isFreshSessionArmed(thread.id),
  );
  const reviewComments = useSyncExternalStore(
    subscribeReviewComments,
    () => getReviewComments(thread.id),
  );
  const stashedEntries = useSyncExternalStore(
    subscribePromptStash,
    getStashEntries,
  );

  const hasThreadMessages = !isHero || (thread.itemCount ?? 0) > 0;
  const sideChatAvailable = hasThreadMessages;
  const forkAvailable = hasThreadMessages;
  const freshSessionAvailable =
    hasThreadMessages && (serverConfig?.freshContextSupported ?? true);
  const secretAvailable =
    serverConfig?.pastedSecretFiles === true || Boolean(workspaceStore.getBackend()?.storePastedSecret);
  const usageLimitsAvailable = Boolean(serverConfig?.usageProviders?.length);
  const hasNonPromptContent = attachments.length > 0 || reviewComments.length > 0;
  const compactAvailable = hasThreadMessages && !hasNonPromptContent;
  const sideChatDraft = !flow ? parseSideChatCommand(draft) : null;

  const modelDisplay = useMemo(
    () => resolveModelDisplay(thread.modelSelection, providers),
    [thread.modelSelection, providers],
  );
  const providerId =
    thread.modelSelection?.instanceId ?? thread.providerInstanceId ?? thread.modelSelection?.provider;
  const provider =
    providers?.find((p) => p.instanceId === providerId) ??
    providers?.find((p) => providerId && p.driverKind === providerId);
  const model = provider?.models?.find((m) => m.id === thread.modelSelection?.model);
  const rawEnabled = model?.supportsAudioInput === true && rawAudioChoice() !== false;
  const supported = provider?.supportedRuntimeModes;
  const available = supported ? modes.filter((mode) => supported.includes(mode)) : modes;
  const currentMode = available.length === 1 ? available[0] : thread.runtimeMode;

  const effectiveCwd = cwd || serverConfig?.cwd || "";
  const normalizedCwd = effectiveCwd.replace(/\\/g, "/").replace(/\/+$/, "");
  useEffect(() => {
    if (!provider?.instanceId || !effectiveCwd) return;
    workspaceStore.ensureProviderWorkspaceSnapshot(provider.instanceId, effectiveCwd);
  }, [provider?.instanceId, effectiveCwd, provider?.workspaceRescannedAt]);

  const matchingSnapshots = useMemo(() => {
    const snaps = provider?.workspaceSnapshots;
    if (!snaps?.length || !normalizedCwd) return [];
    return snaps.filter((s) => {
      const sc = s.cwd?.replace(/\\/g, "/").replace(/\/+$/, "");
      const fc = s.fallbackCwd?.replace(/\\/g, "/").replace(/\/+$/, "");
      return sc === normalizedCwd || (Boolean(fc) && fc === normalizedCwd);
    });
  }, [provider?.workspaceSnapshots, normalizedCwd]);

  const providerSkills = useMemo<ProviderSkillEntry[]>(() => {
    const list: ProviderSkillEntry[] = [];
    for (const snap of matchingSnapshots) {
      if (snap.skills?.length) list.push(...snap.skills);
    }
    if (provider?.skills?.length) list.push(...provider.skills);
    return list;
  }, [matchingSnapshots, provider?.skills]);

  const providerSlashCommands = useMemo<ProviderSlashCommandEntry[]>(() => {
    const list: ProviderSlashCommandEntry[] = [];
    for (const snap of matchingSnapshots) {
      if (snap.slashCommands?.length) list.push(...snap.slashCommands);
    }
    if (provider?.slashCommands?.length) list.push(...provider.slashCommands);
    return list;
  }, [matchingSnapshots, provider?.slashCommands]);

  const [draftLightboxIdx, setDraftLightboxIdx] = useState<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const triggerMenuId = useId();
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null);
  const [paths, setPaths] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [stashOpen, setStashOpen] = useState(false);
  const stashPopoverRef = useRef<HTMLDivElement>(null);
  const [secretPrompt, setSecretPrompt] = useState<{ readonly insertAt: number } | null>(null);
  const [secretName, setSecretName] = useState("API_KEY");
  const [secretValue, setSecretValue] = useState("");
  const [savingSecret, setSavingSecret] = useState(false);

  useEffect(() => {
    setTrigger(null);
    setDraftLightboxIdx(null);
    setStashOpen(false);
    setSecretPrompt(null);
  }, [flow?.id, flow?.question.id, thread.id]);

  useEffect(() => {
    if (stashedEntries.length === 0) setStashOpen(false);
  }, [stashedEntries.length]);

  useEffect(() => {
    if (!stashOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!stashPopoverRef.current?.contains(e.target as Node)) {
        setStashOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setStashOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [stashOpen]);

  const mentionQuery = trigger?.kind === "mention" ? trigger.query : undefined;
  useEffect(() => {
    if (mentionQuery === undefined || !cwd) {
      setPaths([]);
      return;
    }
    let liveSub = true;
    const timer = setTimeout(() => {
      void workspaceStore
        .getBackend()
        ?.listFiles(cwd, mentionQuery)
        .then((files) => {
          if (liveSub) {
            setPaths(
              files
                .filter((f) => f.kind === "file")
                .slice(0, 8)
                .map((f) => f.path),
            );
          }
        })
        .catch(() => {
          if (liveSub) setPaths([]);
        });
    }, 100);
    return () => {
      liveSub = false;
      clearTimeout(timer);
    };
  }, [cwd, mentionQuery]);

  const triggerItems = useMemo<TriggerMenuItem[]>(() => {
    if (!trigger) return [];
    if (trigger.kind === "mention") {
      const skillItems: TriggerMenuItem[] = searchProviderSkills(providerSkills, trigger.query)
        .slice(0, 6)
        .map((skill) => ({ kind: "skill", id: `skill:${skill.name}`, skill }));
      const fileItems: TriggerMenuItem[] = paths.map((path) => ({
        kind: "file",
        id: `file:${path}`,
        path,
      }));
      return [...skillItems, ...fileItems];
    }
    if (trigger.kind === "skill") {
      return searchProviderSkills(providerSkills, trigger.query)
        .map((skill) => ({ kind: "skill", id: `skill:${skill.name}`, skill }));
    }
    return searchSlashCommandItems(
      providerSlashCommands,
      providerSkills,
      trigger.query,
      trigger.atPromptStart,
      {
        secretAvailable,
        sideChatAvailable,
        forkAvailable,
        freshSessionAvailable,
        usageLimitsAvailable,
        compactAvailable,
      },
    )
      .map((command) => ({ kind: "slash", id: command.id, command }));
  }, [
    trigger,
    providerSkills,
    providerSlashCommands,
    paths,
    secretAvailable,
    sideChatAvailable,
    forkAvailable,
    freshSessionAvailable,
    usageLimitsAvailable,
    compactAvailable,
  ]);

  useEffect(() => {
    setIndex(0);
  }, [trigger?.kind, trigger?.start, trigger?.query]);

  const activeIndex = triggerItems.length > 0 ? Math.min(index, triggerItems.length - 1) : 0;
  const triggerMenuOpen = Boolean(trigger && triggerItems.length > 0);

  function trackTrigger(el: ComposerEditorElement) {
    const end = el.selectionStart;
    if (end !== el.selectionEnd) {
      setTrigger(null);
      return;
    }
    const detected = detectComposerTrigger(el.value, end);
    if (flow && detected?.kind === "slash") {
      setTrigger(null);
      return;
    }
    setTrigger(detected);
  }

  function replaceTriggerToken(activeTrigger: ComposerTrigger, replacement: string) {
    const currentDraft = readDraft().draft;
    const before = currentDraft.slice(0, activeTrigger.start) + replacement;
    const after = currentDraft.slice(activeTrigger.end);
    setDraft(before + after);
    setTrigger(null);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(before.length, before.length);
      workspaceStore.setVimMode("INSERT");
    });
  }

  function clearTriggerToken(activeTrigger: ComposerTrigger) {
    const currentDraft = readDraft().draft;
    setDraft(currentDraft.slice(0, activeTrigger.start) + currentDraft.slice(activeTrigger.end));
    setTrigger(null);
  }

  function openSecretComposer(insertAt: number) {
    setSecretName("API_KEY");
    setSecretValue("");
    setSecretPrompt({ insertAt });
  }

  async function submitSecretComposer() {
    if (!secretPrompt || savingSecret) return;
    const trimmedVal = secretValue.trim();
    if (!trimmedVal) return;
    const currentBackend = workspaceStore.getBackend();
    if (!currentBackend?.storePastedSecret) {
      workspaceStore.pushToast("Server does not support storing pasted secrets", "warning");
      return;
    }
    setSavingSecret(true);
    try {
      const { file } = await currentBackend.storePastedSecret(thread.id, trimmedVal);
      const refText = `${pastedSecretReference(secretName, file)} `;
      const currentDraft = readDraft().draft;
      const at = Math.max(0, Math.min(secretPrompt.insertAt, currentDraft.length));
      const before = currentDraft.slice(0, at) + refText;
      const after = currentDraft.slice(at);
      setDraft(before + after);
      setSecretValue("");
      setSecretPrompt(null);
      workspaceStore.pushToast("Secret saved out of chat", "success");
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(before.length, before.length);
        workspaceStore.setVimMode("INSERT");
      });
    } catch (err) {
      workspaceStore.pushToast(
        `Could not store secret: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      setSavingSecret(false);
    }
  }

  function acceptTriggerItem(item: TriggerMenuItem | undefined) {
    if (!trigger || !item) return;
    const activeTrigger = trigger;
    if (item.kind === "file") {
      replaceTriggerToken(activeTrigger, `@${item.path} `);
      return;
    }
    if (item.kind === "skill") {
      replaceTriggerToken(activeTrigger, `$${item.skill.name} `);
      return;
    }
    const cmd = item.command;
    if (cmd.source === "builtin") {
      if (cmd.name === "model") {
        clearTriggerToken(activeTrigger);
        workspaceStore.setActiveModal("models");
        return;
      }
      if (cmd.name === "secret") {
        clearTriggerToken(activeTrigger);
        openSecretComposer(activeTrigger.start);
        return;
      }
      if (cmd.name === "side" || cmd.name === "btw") {
        replaceTriggerToken(activeTrigger, `/${cmd.name} `);
        return;
      }
      if (cmd.name === "fork") {
        if (hasNonPromptContent) {
          workspaceStore.pushToast("Remove attachments or review comments before running /fork", "warning");
          return;
        }
        clearTriggerToken(activeTrigger);
        void workspaceStore.forkThread(thread.id);
        return;
      }
      if (cmd.name === "clear") {
        clearTriggerToken(activeTrigger);
        armFreshSession(thread.id);
        workspaceStore.pushToast("Fresh session armed for your next message", "info");
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          workspaceStore.setVimMode("INSERT");
        });
        return;
      }
    }
    if (cmd.source === "provider" && cmd.name === "usage-limits" && !hasNonPromptContent) {
      clearTriggerToken(activeTrigger);
      workspaceStore.setActiveModal("usage");
      return;
    }
    replaceTriggerToken(activeTrigger, `${cmd.insertText} `);
  }

  const handleStashPrompt = useCallback(() => {
    if (flow) return;
    const current = readDraft();
    if (!current.draft.trim() && current.attachments.length === 0) {
      workspaceStore.pushToast("Nothing to stash", "info");
      return;
    }
    const res = stashEntry({
      prompt: current.draft,
      attachments: toStashAttachments(current.attachments),
    });
    if (!res.ok) {
      workspaceStore.pushToast(res.error ?? "Failed to stash prompt", "error");
      return;
    }
    for (const a of current.attachments) releaseDraftBlobUrl(draftKey, a.previewUrl);
    saveDraft(emptyDraft);
    setTrigger(null);
    if (res.entry?.droppedImageNames.length) {
      workspaceStore.pushToast(
        `Prompt stashed (${res.entry.droppedImageNames.length} oversized image(s) skipped)`,
        "warning",
      );
    } else {
      workspaceStore.pushToast("Prompt stashed", "success");
    }
  }, [flow, readDraft, draftKey, saveDraft]);

  const handlePopStash = useCallback(
    (entryId?: string) => {
      if (flow) return;
      const entry = popStashEntry(entryId);
      if (!entry) {
        workspaceStore.pushToast("Prompt stash is empty", "info");
        return;
      }
      const current = readDraft();
      const mergedDraft = mergePromptWithStash(current.draft, entry.prompt);
      const restoredAttachments = fromStashAttachments(entry.attachments);
      saveDraft({
        ...current,
        draft: mergedDraft,
        attachments: [...current.attachments, ...restoredAttachments],
      });
      setStashOpen(false);
      setTrigger(null);
      if (entry.droppedImageNames.length > 0) {
        workspaceStore.pushToast(
          `Restored prompt (${entry.droppedImageNames.length} oversized image(s) had been skipped)`,
          "warning",
        );
      } else {
        workspaceStore.pushToast("Prompt restored", "success");
      }
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(mergedDraft.length, mergedDraft.length);
        workspaceStore.setVimMode("INSERT");
      });
    },
    [flow, readDraft, saveDraft, textareaRef],
  );

  useEffect(() => {
    const onComposerStash = (event: Event) => {
      if (!active) return;
      const detail = (event as CustomEvent<{ action?: "stash" | "pop" | "toggle"; id?: string }>).detail;
      if (detail?.action === "pop") {
        handlePopStash(detail.id);
        return;
      }
      if (detail?.action === "stash") {
        handleStashPrompt();
        return;
      }
      const current = readDraft();
      if (current.draft.trim() || current.attachments.length > 0) {
        handleStashPrompt();
        return;
      }
      const entries = getStashEntries();
      if (entries.length === 1) {
        handlePopStash(entries[0]!.id);
      } else if (entries.length > 1) {
        setStashOpen((open) => !open);
      } else {
        workspaceStore.pushToast("Nothing to stash", "info");
      }
    };
    window.addEventListener("vi3code:composer-stash", onComposerStash);
    return () => window.removeEventListener("vi3code:composer-stash", onComposerStash);
  }, [active, handlePopStash, handleStashPrompt, readDraft]);
  function attach(
    files: File[],
    inlineOptions?: {
      readonly mode: "paste" | "picker" | "drop";
      readonly start?: number;
      readonly end?: number;
    },
  ) {
    if (!customAllowed || flow?.disabled || files.length === 0) return;
    const mode = inlineOptions?.mode ?? "picker";
    const currentSnapshot = readDraft();
    const shouldInsertInline = mode === "paste" || currentSnapshot.draft.length > 0;
    const newAttachments: ChatAttachmentInput[] = [];
    const inlineRefs: string[] = [];
    const imagesToRead: Array<{ readonly id: string; readonly file: File }> = [];
    const newReadingIds: string[] = [];

    for (const file of files) {
      const id = crypto.randomUUID?.() ?? String(++attachmentSequence);
      const mimeType = file.type || "application/octet-stream";
      const isImage = mimeType.startsWith("image/");
      const displayName = file.name || (isImage ? "image.png" : "attachment");

      if (shouldInsertInline && isImage) {
        inlineRefs.push(formatInlineImageRef(displayName, toImageContextId(id)));
      }

      if (!isSupportedPersistedImage(file)) {
        const previewUrl =
          isImage || mimeType.startsWith("video/")
            ? URL.createObjectURL(file)
            : undefined;
        if (previewUrl) retainDraftBlobUrl(draftKey, previewUrl);
        newAttachments.push({
          id,
          name: displayName,
          mimeType,
          sizeBytes: file.size,
          file,
          previewUrl,
        });
        continue;
      }

      newReadingIds.push(id);
      newAttachments.push({
        id,
        name: displayName,
        mimeType,
        sizeBytes: file.size,
      });
      imagesToRead.push({ id, file });
    }

    let nextDraft = currentSnapshot.draft;
    let nextCaret: number | null = null;
    if (inlineRefs.length > 0) {
      const rawStart =
        inlineOptions?.start ??
        (document.activeElement === textareaRef.current && textareaRef.current
          ? textareaRef.current.selectionStart
          : currentSnapshot.draft.length);
      const rawEnd =
        inlineOptions?.end ??
        (document.activeElement === textareaRef.current && textareaRef.current
          ? textareaRef.current.selectionEnd
          : rawStart);
      const start = Math.max(0, Math.min(rawStart, currentSnapshot.draft.length));
      const end = Math.max(start, Math.min(rawEnd, currentSnapshot.draft.length));
      const before = currentSnapshot.draft.slice(0, start);
      const after = currentSnapshot.draft.slice(end);
      const leadingSpace = before.length > 0 && !/\s$/.test(before) ? " " : "";
      const joined = inlineRefs.join(" ");
      const trailingSpace = after.length === 0 || !/^\s/.test(after) ? " " : "";
      const inserted = leadingSpace + joined + trailingSpace;
      nextDraft = before + inserted + after;
      nextCaret = start + inserted.length;
    }

    if (newReadingIds.length > 0) {
      setReadingIds((prev) => {
        const next = new Set(prev);
        for (const id of newReadingIds) next.add(id);
        return next;
      });
    }

    saveDraft({
      ...currentSnapshot,
      draft: nextDraft,
      attachments: [...currentSnapshot.attachments, ...newAttachments],
    });

    if (nextCaret !== null) {
      const targetCaret = nextCaret;
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(targetCaret, targetCaret);
        workspaceStore.setVimMode("INSERT");
        trackTrigger(el);
      });
    }

    for (const { id, file } of imagesToRead) {
      const reader = new FileReader();
      readersRef.current.set(id, reader);
      // A timeout can move a still-loading answer attachment back into the thread.
      const finish = (dataUrl?: string) => {
        if (readersRef.current.get(id) === reader) {
          readersRef.current.delete(id);
        }
        setReadingIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        const pending = readDraft();
        const moved = !pending.attachments.some((a) => a.id === id);
        const destination = moved ? readThreadDraft(draftKey) : pending;
        if (!destination.attachments.some((a) => a.id === id)) return;
        const updatedDraft = dataUrl
          ? destination.draft
          : removeInlineImageRefsForId(destination.draft, toImageContextId(id));
        const updated = {
          ...destination,
          draft: updatedDraft,
          attachments: destination.attachments.flatMap((a) =>
            a.id !== id ? [a] : dataUrl ? [{ ...a, dataUrl }] : [],
          ),
        };
        if (moved) saveThreadDraft(draftKey, updated);
        else saveDraft(updated);
        if (!dataUrl) workspaceStore.pushToast("Could not read " + file.name, "error");
      };
      reader.onload = () => finish(String(reader.result));
      reader.onerror = () => finish();
      reader.onabort = () => {
        if (readersRef.current.get(id) === reader) {
          readersRef.current.delete(id);
        }
      };
      reader.readAsDataURL(file);
    }
  }

  const isAttachmentReady = (a: ChatAttachmentInput) =>
    !(a.id && readingIds.has(a.id)) && Boolean(a.dataUrl || a.file || a.id);

  const [voiceState, setVoiceState] = useState<"idle" | "starting" | "recording" | "transcribing">("idle");
  const voicePhaseRef = useRef<"idle" | "starting" | "recording" | "transcribing">("idle");
  const waveformListenersRef = useRef(new Set<WaveformListener>());
  const subscribeWaveform = useCallback((listener: WaveformListener) => {
    waveformListenersRef.current.add(listener);
    return () => {
      waveformListenersRef.current.delete(listener);
    };
  }, []);
  const emitWaveform = useCallback((chunk: number[]) => {
    for (const listener of waveformListenersRef.current) listener(chunk);
  }, []);
  const captureRaw = useRef(false);
  const requiresModifier =
    preferences.sendShortcut === "mod-enter" ||
    (preferences.sendShortcut === "mod-enter-multiline" && draft.includes("\n"));
  const defaultSteer = running && preferences.followUpBehavior === "steer";
  const recordingNote = voiceState === "recording" && captureRaw.current;
  const backend = useSyncExternalStore(workspaceStore.subscribe, workspaceStore.getBackend);
  const questionDisabled =
    !backend ||
    flow?.disabled ||
    voiceState !== "idle" ||
    attachments.some((a) => !isAttachmentReady(a));
  const canSend = flow
    ? !questionDisabled && flow.canAdvance
    : (voiceState === "idle" || recordingNote) &&
      !sending &&
      (recordingNote || !!draft.trim() || attachments.length > 0 || reviewComments.length > 0) &&
      attachments.every(isAttachmentReady);

  const injection = useSyncExternalStore(workspaceStore.subscribe, () =>
    workspaceStore.getState().composerInjections[thread.id],
  );
  const focusRequest = useSyncExternalStore(workspaceStore.subscribe, () =>
    workspaceStore.getState().focusComposerRequest,
  );
  const voiceToggleRequest = useSyncExternalStore(workspaceStore.subscribe, () =>
    workspaceStore.getState().voiceToggleRequest,
  );
  const threadId = thread.id;

  const { suggestion, dismiss: dismissSuggestion, isCurrent } = usePromptSuggestion(
    backend, threadId, draftKey, suggestionRun,
  );
  const promptSuggestion =
    !flow && !running && !sending && !trigger && !injection && voiceState === "idle" &&
    !draft.length && !attachments.length && !firstQueuedRunId ? suggestion : null;

  const acceptPromptSuggestion = () => {
    const input = textareaRef.current;
    const current = readDraft();
    if (!promptSuggestion || !input || !isCurrent()) return;
    // A keypress or paste can land after the hint rendered but before its click.
    if (input.value || current.draft || current.attachments.length || current.sending) return;
    setDraft(promptSuggestion.text);
    dismissSuggestion();
    input.focus();
    workspaceStore.setVimMode("INSERT");
  };

  const [stopClickedRunId, setStopClickedRunId] = useState<string | null>(null);
  const [forceStopping, setForceStopping] = useState(false);
  useEffect(() => {
    setStopClickedRunId(null);
    setForceStopping(false);
  }, [running, activeRunId]);

  const showForceStop =
    running &&
    (stopClickedRunId !== null ||
      activeRunStatus === "interrupting" ||
      hasActiveInterruptRequest);

  // Auto-focus composer in INSERT mode after creating a new blank thread
  useEffect(() => {
    if (!threadId || !focusRequest || focusRequest.threadId !== threadId) return;
    if (!textareaRef.current || !active) return;
    textareaRef.current.focus();
    workspaceStore.clearFocusComposerRequest(focusRequest.nonce);
  }, [active, threadId, focusRequest, textareaRef]);

  const [voiceSecs, setVoiceSecs] = useState(0);
  const pcmRecorderRef = useRef<PcmVoiceRecorder | null>(null);
  const browserSpeechRef = useRef<BrowserSpeechHandle | null>(null);

  useEffect(() => {
    if (voiceState !== "recording") {
      setVoiceSecs(0);
      return;
    }
    const timer = setInterval(() => setVoiceSecs((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [voiceState]);

  useEffect(() => {
    return () => {
      void pcmRecorderRef.current?.cancel();
      pcmRecorderRef.current = null;
      browserSpeechRef.current?.cancel();
    };
  }, []);

  useEffect(() => {
    if (voiceState !== "recording" || !active) return;
    function discard(e: KeyboardEvent) {
      if (e.key !== "Escape" || workspaceStore.getState().activeModal) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void pcmRecorderRef.current?.cancel();
      pcmRecorderRef.current = null;
      browserSpeechRef.current?.cancel();
      browserSpeechRef.current = null;
      voicePhaseRef.current = "idle";
      setVoiceState("idle");
    }
    window.addEventListener("keydown", discard, true);
    return () => window.removeEventListener("keydown", discard, true);
  }, [voiceState, active]);

  const appendDictatedText = (spoken: string) => {
    const cleaned = spoken.trim();
    if (!cleaned) {
      workspaceStore.pushToast("No speech detected", "info");
      return;
    }
    const current = readDraft();
    const sep = current.draft && !/\s$/.test(current.draft) ? " " : "";
    const nextDraft = current.draft + sep + cleaned;
    saveDraft({ ...current, draft: nextDraft });
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextDraft.length, nextDraft.length);
      workspaceStore.setVimMode("INSERT");
    });
  };

  const toggleVoiceDictation = async () => {
    const phase = voicePhaseRef.current;
    if (phase === "idle" && (!customAllowed || flow?.disabled)) return;
    if (phase === "starting" || phase === "transcribing") return;
    if (phase === "recording") {
      voicePhaseRef.current = "transcribing";
      setVoiceState("transcribing");
      try {
        if (browserSpeechRef.current) {
          const handle = browserSpeechRef.current;
          browserSpeechRef.current = null;
          const text = await handle.stop();
          appendDictatedText(text);
        } else if (pcmRecorderRef.current) {
          const rec = pcmRecorderRef.current;
          pcmRecorderRef.current = null;
          const pcm = await rec.stop();
          const currentBackend = workspaceStore.getBackend();
          if (captureRaw.current) {
            const note = await recordingAttachment(pcm);
            setAttachments((prev) => [...prev, note]);
            textareaRef.current?.focus();
            return true;
          } else if (currentBackend?.transcribeVoice && pcm.length > 0) {
            const text = await currentBackend.transcribeVoice(pcm);
            appendDictatedText(text);
          } else {
            workspaceStore.pushToast("Server speech transcription is not configured", "warning");
          }
        }
      } catch (err) {
        workspaceStore.pushToast(
          `Voice error: ${err instanceof Error ? err.message : String(err)}`,
          "error",
        );
      } finally {
        voicePhaseRef.current = "idle";
        setVoiceState("idle");
      }
      return;
    }

    const currentBackend = workspaceStore.getBackend();
    captureRaw.current = rawEnabled;
    if (rawEnabled || currentBackend?.transcribeVoice) {
      const rec = new PcmVoiceRecorder();
      pcmRecorderRef.current = rec;
      voicePhaseRef.current = "starting";
      setVoiceState("starting");
      try {
        await rec.start(
          (chunk) => emitWaveform(chunk),
          devicePreferences().voiceMicrophones?.[0]?.deviceId,
        );
        if (pcmRecorderRef.current !== rec) {
          await rec.cancel();
          return;
        }
        voicePhaseRef.current = "recording";
        setVoiceState("recording");
        return;
      } catch (err) {
        await rec.cancel();
        pcmRecorderRef.current = null;
        voicePhaseRef.current = "idle";
        setVoiceState("idle");
        if (rawEnabled || !isBrowserSpeechAvailable()) {
          workspaceStore.pushToast(
            `Microphone unavailable: ${err instanceof Error ? err.message : String(err)}`,
            "error",
          );
          return;
        }
      }
    }

    if (isBrowserSpeechAvailable()) {
      const handle = startBrowserSpeech();
      if (handle) {
        browserSpeechRef.current = handle;
        voicePhaseRef.current = "recording";
        setVoiceState("recording");
        return;
      }
    }

    voicePhaseRef.current = "idle";
    workspaceStore.pushToast(
      "Voice dictation requires a microphone and T3 Code speech backend",
      "warning",
    );
  };

  // A question is a reply to an existing request, never a queued message.
  const moveQuestion = (delta: -1 | 1) => {
    if (!flow || questionDisabled) return;
    const fromOption = document.activeElement?.closest(".vi-question");
    flow.move(delta);
    if (fromOption)
      requestAnimationFrame(() => {
        const root = textareaRef.current?.closest(".vi-composer");
        const target =
          root?.querySelector<HTMLButtonElement>(".vi-answer[aria-pressed=true]") ??
          root?.querySelector<HTMLButtonElement>(".vi-answer") ??
          textareaRef.current;
        target?.focus();
      });
  };
  const respond = async (dismiss = false) => {
    if (!flow || questionDisabled || !backend || (!dismiss && !canSend)) return;
    const live = workspaceStore
      .getState()
      .projections[thread.id]?.runtimeRequests?.find((r) => r.id === flow.id);
    if (live?.status !== "pending" || live.responseCapability?.type === "not_resumable") return;
    if (!dismiss && !flow.last) {
      moveQuestion(1);
      return;
    }
    if (!flow.begin()) return;
    try {
      if (dismiss) {
        if (!prompt?.dismissible || !backend.dismissUserInput)
          throw new Error("Cannot dismiss this question");
        await backend.dismissUserInput(thread.id, flow.id);
      } else {
        await backend.respondToRequest(thread.id, flow.id, "accept", undefined, flow.answers!, flow.files);
      }
      if (scrollContainerRef.current) jumpToLatest();
    } catch (error) {
      flow.retry();
      workspaceStore.pushToast("Response failed: " + String(error), "error");
    }
  };
  const handleSend = async (steer = defaultSteer) => {
    const rawDraftAtSend = readDraft().draft;
    const sideChatCommand = parseSideChatCommand(rawDraftAtSend);
    if (flow && !sideChatCommand) return respond();
    if ((!canSend && !sideChatCommand) || readDraft().sending) return;
    const input = textareaRef.current;
    if (recordingNote && !(await toggleVoiceDictation())) return;
    const pendingComments = getReviewComments(thread.id);
    const context = pendingComments.length > 0 ? buildReviewCommentContext(pendingComments) : undefined;
    const currentSnapshot = readDraft();
    const trimmedPrompt = currentSnapshot.draft.trim();
    const holdsOnlyText = currentSnapshot.attachments.length === 0 && pendingComments.length === 0;

    const clearComposerAfterLocalCommand = (keepFocus = false) => {
      if (readDraft() !== currentSnapshot) return;
      saveDraft(emptyDraft);
      setTrigger(null);
      if (!keepFocus && input?.isConnected && input === textareaRef.current && document.activeElement === input) {
        input.blur();
        workspaceStore.setVimMode("NORMAL");
      }
    };

    // 1. `/btw [prompt]` or `/side [prompt]` — always forks a side chat and never steers/queues the main thread.
    if (sideChatCommand) {
      if (!sideChatAvailable) {
        workspaceStore.pushToast("Send a message in this thread before starting a side chat", "warning");
        return;
      }
      const pending = { ...currentSnapshot, sending: true };
      saveDraft(pending);
      try {
        const hasSideContent = Boolean(
          sideChatCommand.prompt ||
            pending.attachments.length > 0 ||
            (context?.records?.length ?? 0) > 0,
        );
        const forkedId = await workspaceStore.startSideChat(
          thread.id,
          hasSideContent
            ? {
                text: sideChatCommand.prompt,
                attachments: pending.attachments,
                ...(context !== undefined ? { context } : {}),
              }
            : undefined,
        );
        if (!forkedId) return;
        if (pendingComments.length > 0) {
          if (getReviewComments(thread.id) === pendingComments) {
            clearReviewComments(thread.id);
          } else {
            for (const comment of pendingComments) removeReviewComment(thread.id, comment.id);
          }
        }
        if (readDraft() !== pending) return;
        for (const a of pending.attachments) releaseDraftBlobUrl(draftKey, a.previewUrl);
        saveDraft(emptyDraft);
        setTrigger(null);
      } finally {
        const current = readDraft();
        if (current.sending) saveDraft({ ...current, sending: false });
      }
      return;
    }

    // 2. Local text-only slash commands matching upstream T3 Code main.
    if (holdsOnlyText && !flow) {
      if (isModelComposerCommand(trimmedPrompt)) {
        clearComposerAfterLocalCommand();
        workspaceStore.setActiveModal("models");
        return;
      }
      if (isSecretComposerCommand(trimmedPrompt)) {
        if (!secretAvailable) {
          workspaceStore.pushToast("Server does not support storing pasted secrets", "warning");
          return;
        }
        clearComposerAfterLocalCommand(true);
        openSecretComposer(0);
        return;
      }
      if (isUsageLimitsCommand(trimmedPrompt)) {
        clearComposerAfterLocalCommand();
        workspaceStore.setActiveModal("usage");
        return;
      }
      if (isForkComposerCommand(trimmedPrompt)) {
        if (!forkAvailable) {
          workspaceStore.pushToast("Cannot fork from the last response.", "info");
          return;
        }
        clearComposerAfterLocalCommand();
        void workspaceStore.forkThread(thread.id);
        return;
      }
      if (isClearComposerCommand(trimmedPrompt)) {
        if (!freshSessionAvailable) {
          workspaceStore.pushToast("Fresh sessions are not available on this thread.", "info");
          return;
        }
        armFreshSession(thread.id);
        clearComposerAfterLocalCommand(true);
        workspaceStore.pushToast("Fresh session armed for your next message", "info");
        requestAnimationFrame(() => textareaRef.current?.focus());
        return;
      }
      const feedbackCmd = parseCodexFeedbackCommand(trimmedPrompt);
      if (feedbackCmd && backend?.uploadFeedback && (provider?.driverKind === "codex" || backend.mode === "demo")) {
        const pending = { ...currentSnapshot, sending: true };
        saveDraft(pending);
        try {
          const res = await backend.uploadFeedback(thread.id, feedbackCmd.reason);
          workspaceStore.pushToast(`Feedback sent (ID: ${res.feedbackId})`, "success");
          if (readDraft() === pending) {
            saveDraft(emptyDraft);
            setTrigger(null);
          }
        } catch (err) {
          workspaceStore.pushToast(
            `Could not send feedback: ${err instanceof Error ? err.message : String(err)}`,
            "error",
          );
        } finally {
          const current = readDraft();
          if (current.sending) saveDraft({ ...current, sending: false });
        }
        return;
      }
    }

    const useFreshContext = freshSessionAvailable && isFreshSessionArmed(thread.id);
    const effectiveSteer =
      useFreshContext || (holdsOnlyText && isCompactComposerCommand(trimmedPrompt)) ? false : steer;
    const pending = { ...currentSnapshot, sending: true };
    saveDraft(pending);
    // Arm bottom-following immediately so incoming user messages and composer shrinkage never disarm it.
    if (scrollContainerRef.current) jumpToLatest();
    try {
      const ok = await workspaceStore.sendMessage(thread.id, pending.draft, {
        steer: effectiveSteer,
        attachments: pending.attachments,
        ...(context !== undefined ? { context } : {}),
        ...(useFreshContext ? { freshContext: true } : {}),
      });
      if (ok !== true) return;
      if (holdsOnlyText && isSkillReloadCommand(trimmedPrompt) && provider?.instanceId && effectiveCwd) {
        workspaceStore.ensureProviderWorkspaceSnapshot(provider.instanceId, effectiveCwd, { force: true });
      }
      if (useFreshContext) disarmFreshSession(thread.id);
      if (pendingComments.length > 0) {
        if (getReviewComments(thread.id) === pendingComments) {
          clearReviewComments(thread.id);
        } else {
          for (const comment of pendingComments) removeReviewComment(thread.id, comment.id);
        }
      }
      // Dispatch can resolve before the next run reaches the thread stream.
      dismissSuggestion();
      if (scrollContainerRef.current) jumpToLatest();
      // Preserve edits made while awaiting the backend.
      if (readDraft() !== pending) return;
      for (const a of pending.attachments) releaseDraftBlobUrl(draftKey, a.previewUrl);
      saveDraft(emptyDraft);
      requestAnimationFrame(() => {
        const el = scrollContainerRef.current;
        if (el && isNearBottomRef.current) scrollToBottom(el);
      });
      if (!input?.isConnected || input !== textareaRef.current) return;
      setTrigger(null);
      if (document.activeElement === input) {
        input.blur();
        workspaceStore.setVimMode("NORMAL");
      }
    } catch (error) {
      workspaceStore.pushToast(String(error), "error");
    } finally {
      const current = readDraft();
      if (current.sending) saveDraft({ ...current, sending: false });
    }
  };

  useEffect(() => {
    if (
      !active ||
      !threadId ||
      !injection ||
      workspaceStore.getState().composerInjections[threadId]?.nonce !== injection.nonce
    )
      return;
    const current = readThreadDraft(draftKey);
    saveThreadDraft(draftKey, {
      ...current,
      draft: [current.draft, injection.text].filter(Boolean).join("\n\n"),
      attachments: [...current.attachments, ...(injection.attachments ?? [])],
    });
    workspaceStore.clearComposerInjection(threadId, injection.nonce);
    setTrigger(null);
    textareaRef.current?.focus();
    workspaceStore.setVimMode("INSERT");
  }, [active, injection, threadId, draftKey, textareaRef]);

  const toggleVoiceRef = useRef<() => void>(() => {});
  toggleVoiceRef.current = () => {
    void toggleVoiceDictation();
  };

  useEffect(() => {
    if (
      !active ||
      !threadId ||
      !voiceToggleRequest ||
      voiceToggleRequest.threadId !== threadId ||
      (voiceToggleRequest.paneId && voiceToggleRequest.paneId !== paneId) ||
      workspaceStore.getState().voiceToggleRequest?.nonce !== voiceToggleRequest.nonce
    )
      return;
    workspaceStore.clearVoiceToggleRequest(voiceToggleRequest.nonce);
    toggleVoiceRef.current();
  }, [active, paneId, threadId, voiceToggleRequest]);

  const removeAttachment = (id?: string, options?: { readonly keepDraft?: boolean }) => {
    if (id) {
      const reader = readersRef.current.get(id);
      if (reader) {
        readersRef.current.delete(id);
        try {
          reader.abort();
        } catch {
          // ignore
        }
      }
      setReadingIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
    const current = readDraft();
    const removed = current.attachments.find((x) => x.id === id);
    if (removed) releaseDraftBlobUrl(draftKey, removed.previewUrl);
    const nextDraft =
      !options?.keepDraft && id
        ? removeInlineImageRefsForId(current.draft, toImageContextId(id))
        : current.draft;
    saveDraft({
      ...current,
      draft: nextDraft,
      attachments: current.attachments.filter((x) => x.id !== id),
    });
  };

  const handleInlineImageRemoved = (contextId: string) => {
    const current = readDraft();
    const matched = current.attachments.find(
      (a) => a.id && toImageContextId(a.id) === contextId,
    );
    if (matched?.id) {
      removeAttachment(matched.id, { keepDraft: true });
    }
  };

  return (
    <div
      className={
        isHero
          ? "relative w-full"
          : "absolute inset-x-0 bottom-0 z-20 pointer-events-none bg-gradient-to-t from-[var(--bg-app)] via-[var(--bg-app)]/75 to-transparent pt-8 pb-3 px-3 sm:px-4"
      }
    >
      {voiceState === "recording" && <LiveWaveform subscribe={subscribeWaveform} />}
      {!isHero && showLatest && !triggerMenuOpen && !stashOpen && voiceState !== "recording" && (
        <div className="flex justify-center mb-2.5">
          <button
            type="button"
            onClick={jumpToLatest}
            title="Jump to latest (G)"
            className="mx-auto pointer-events-auto flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--bg-elevated)]/85 backdrop-blur-md shadow-lg hover:bg-[var(--bg-hover)] text-xs py-1.5 px-3 transition-colors cursor-pointer"
          >
            <ArrowDown size={14} /> Scroll to end <kbd className="text-[var(--text-muted)]">G</kbd>
          </button>
        </div>
      )}
      <div style={isHero ? undefined : { maxWidth: width }} className="mx-auto w-full">
        <div
          onDragOver={(e) => {
            if (Array.from(e.dataTransfer.types).includes("Files")) e.preventDefault();
          }}
          onDrop={(e) => {
            const files = Array.from(e.dataTransfer.files);
            if (files.length) {
              e.preventDefault();
              attach(files, { mode: "drop" });
            }
          }}
          className={`vi-composer pointer-events-auto relative rounded-2xl border backdrop-blur-xl transition-colors ${
            isHero
              ? "bg-[var(--bg-panel)]/90 shadow-[0_14px_44px_rgba(0,0,0,0.34)]"
              : "bg-[var(--bg-panel)]/76 shadow-[0_12px_36px_rgba(0,0,0,0.36)]"
          } ${
            active && vimMode === "INSERT"
              ? "border-[var(--accent)]/75 ring-2 ring-[var(--accent-soft)]"
              : isHero
                ? "border-[var(--border)]/90"
                : "border-[var(--border)]/85"
          }`}
        >
          {freshSessionArmed && freshSessionAvailable && !flow && (
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--accent-soft)]/50 px-3.5 py-1.5 text-xs text-[var(--accent)]">
              <span className="truncate">
                Fresh session armed — your next message starts without earlier context.
              </span>
              <button
                type="button"
                onClick={() => disarmFreshSession(thread.id)}
                className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
          {secretPrompt && (
            <div
              role="dialog"
              aria-label="Store secret out of chat"
              onPointerDown={(e) => e.stopPropagation()}
              className="border-b border-[var(--border)] bg-[var(--bg-elevated)]/95 px-3.5 py-2.5 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <KeyRound size={13} className="text-[var(--accent)]" />
                  Add secret (stored in a local file, kept out of chat)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSecretPrompt(null);
                    textareaRef.current?.focus();
                  }}
                  className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X size={13} />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={secretName}
                  onChange={(e) => setSecretName(e.target.value)}
                  onFocus={() => workspaceStore.setVimMode("INSERT")}
                  placeholder="Name (e.g. API_KEY)"
                  className="w-36 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
                <input
                  type="password"
                  autoFocus
                  value={secretValue}
                  onChange={(e) => setSecretValue(e.target.value)}
                  onFocus={() => workspaceStore.setVimMode("INSERT")}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setSecretPrompt(null);
                      textareaRef.current?.focus();
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      e.stopPropagation();
                      void submitSecretComposer();
                    }
                  }}
                  placeholder="Paste secret value…"
                  className="min-w-[180px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!secretValue.trim() || savingSecret}
                  onClick={() => void submitSecretComposer()}
                  className="rounded-lg bg-[var(--accent)] px-3 py-1.5 font-mono text-xs font-semibold text-[var(--bg-status)] disabled:opacity-40 cursor-pointer"
                >
                  {savingSecret ? "Saving…" : "Save"}
                </button>
              </div>
            </div>
          )}
          {flow && prompt && (
            <QuestionPanel
              key={JSON.stringify([flow.id, flow.question.id])}
              flow={flow}
              prompt={prompt}
              threadId={threadId}
              cwd={cwd}
              editor={textareaRef}
              active={active}
              disabled={questionDisabled}
              advance={() => void respond()}
              dismiss={() => void respond(true)}
            />
          )}
          {triggerMenuOpen && trigger && (
            <div
              id={triggerMenuId}
              role="listbox"
              aria-label={
                trigger.kind === "slash"
                  ? "Slash commands"
                  : trigger.kind === "skill"
                    ? "Skills"
                    : "Mentions and files"
              }
              className="absolute bottom-full mb-2 z-20 w-full rounded-xl border border-[var(--border)] shadow-xl bg-[var(--bg-panel)]/95 backdrop-blur-xl p-1 max-h-64 overflow-y-auto"
            >
              {triggerItems.map((item, i) => {
                const selected = i === activeIndex;
                return (
                  <button
                    type="button"
                    key={item.id}
                    id={`${triggerMenuId}-opt-${i}`}
                    role="option"
                    aria-selected={selected}
                    ref={(el) => {
                      if (selected) el?.scrollIntoView({ block: "nearest" });
                    }}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                      selected
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    }`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setIndex(i)}
                    onClick={() => acceptTriggerItem(item)}
                  >
                    {item.kind === "skill" && (
                      <>
                        <Sparkles size={13} className="shrink-0 opacity-85" />
                        <span className="font-mono font-medium shrink-0">${item.skill.name}</span>
                        <span className="shrink-0 rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1 py-0.5 text-[10px] font-medium leading-none text-[var(--text-muted)]">
                          Skill
                        </span>
                        {(item.skill.shortDescription ?? item.skill.description) && (
                          <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-muted)]">
                            {item.skill.shortDescription ?? item.skill.description}
                          </span>
                        )}
                      </>
                    )}
                    {item.kind === "file" && (
                      <>
                        <FileText size={13} className="shrink-0 opacity-75" />
                        <span className="min-w-0 flex-1 truncate font-mono">{item.path}</span>
                      </>
                    )}
                    {item.kind === "slash" && (
                      <>
                        {item.command.source === "skill" ? (
                          <Sparkles size={13} className="shrink-0 opacity-85" />
                        ) : (
                          <Terminal size={13} className="shrink-0 opacity-80" />
                        )}
                        <span className="font-mono font-medium shrink-0">{item.command.label}</span>
                        {item.command.hint && (
                          <span className="font-mono text-[10.5px] text-[var(--text-muted)] shrink-0">
                            {item.command.hint}
                          </span>
                        )}
                        <span className="shrink-0 rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1 py-0.5 text-[10px] font-medium leading-none text-[var(--text-muted)]">
                          {item.command.source === "builtin"
                            ? "Built-in"
                            : item.command.source === "skill"
                              ? "Skill"
                              : "Command"}
                        </span>
                        {item.command.description && (
                          <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-muted)]">
                            {item.command.description}
                          </span>
                        )}
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          {stashOpen && stashedEntries.length > 0 && !flow && (
            <div
              ref={stashPopoverRef}
              role="dialog"
              aria-label="Prompt stash"
              className="absolute bottom-full right-0 mb-2 z-30 w-[min(420px,calc(100vw-2rem))] rounded-xl border border-[var(--border)] bg-[var(--bg-panel)]/95 backdrop-blur-xl shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                  <Bookmark size={13} className="text-[var(--accent)]" />
                  <span>Prompt stash</span>
                  <span className="rounded-full bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                    {stashedEntries.length}
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Close prompt stash"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setStashOpen(false)}
                  className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X size={13} />
                </button>
              </div>
              <div className="max-h-64 overflow-y-auto divide-y divide-[var(--border)]/60">
                {stashedEntries.map((entry) => {
                  const preview = entry.prompt.trim().replace(/\s+/g, " ") || "(attachments only)";
                  const timeLabel = formatStashTime(entry.createdAt);
                  return (
                    <div
                      key={entry.id}
                      className="flex items-start gap-2 px-3 py-2 hover:bg-[var(--bg-hover)]/45 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] text-[var(--text-primary)]" title={entry.prompt}>
                          {preview}
                        </p>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                          {timeLabel && <span className="tabular-nums">{timeLabel}</span>}
                          {entry.attachments.length > 0 && (
                            <span>
                              {entry.attachments.length}{" "}
                              {entry.attachments.length === 1 ? "attachment" : "attachments"}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handlePopStash(entry.id)}
                          title="Restore prompt"
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]/60 hover:text-[var(--accent)] cursor-pointer"
                        >
                          <RotateCcw size={11} />
                          <span>Restore</span>
                        </button>
                        <button
                          type="button"
                          aria-label="Delete stashed prompt"
                          title="Delete stashed prompt"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            if (!removeStashEntry(entry.id)) {
                              workspaceStore.pushToast("Failed to delete stashed prompt", "error");
                            }
                          }}
                          className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--red-soft)] hover:text-[var(--red)] cursor-pointer"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {promptSuggestion && (
            <div
              data-prompt-suggestion="true"
              className="flex items-start gap-2 rounded-t-2xl border-b border-[var(--border)] bg-[var(--bg-elevated)]/70 px-3 py-2"
            >
              <button
                type="button"
                data-accept-suggestion
                onMouseDown={(event) => event.preventDefault()}
                onClick={acceptPromptSuggestion}
                title={promptSuggestion.text + " · Tab to accept"}
                className="group/suggestion flex min-w-0 flex-1 items-start gap-2 text-left cursor-pointer rounded focus-visible:outline-[var(--accent)]"
              >
                <Sparkles size={13} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                <span className="line-clamp-2 min-w-0 flex-1 text-[12.5px] leading-snug text-[var(--text-secondary)] group-hover/suggestion:text-[var(--text-primary)]">
                  {promptSuggestion.text}
                </span>
                {active && (
                  <kbd className="mt-0.5 shrink-0 rounded border border-[var(--border)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--text-muted)]">
                    Tab
                  </kbd>
                )}
              </button>
              <button
                type="button"
                aria-label="Dismiss prompt suggestion"
                title="Dismiss prompt suggestion (Esc)"
                onMouseDown={(e) => e.preventDefault()}
                data-dismiss-suggestion
                onClick={dismissSuggestion}
                className="mt-0.5 shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X size={13} />
              </button>
            </div>
          )}
          <input
            ref={picker}
            hidden
            type="file"
            multiple
            onChange={(e) => {
              attach(Array.from(e.target.files ?? []), { mode: "picker" });
              e.target.value = "";
            }}
          />
          {attachments.some((a) => !isAudioAttachment(a)) &&
            (() => {
              const draftVisualAndFiles = attachments.filter((a) => !isAudioAttachment(a));
              const readyLightboxImages: LightboxImage[] = [];
              const lightboxIndexByIdx = new Map<number, number>();
              draftVisualAndFiles.forEach((a, i) => {
                if (!isImageAttachment(a)) return;
                const src = a.dataUrl || a.previewUrl;
                if (src) {
                  lightboxIndexByIdx.set(i, readyLightboxImages.length);
                  readyLightboxImages.push({ src, alt: a.name || "Image" });
                }
              });
              return (
                <>
                  <div className="flex flex-wrap items-center gap-2.5 px-3 pt-3 pb-0.5">
                    {draftVisualAndFiles.map((a, i) => {
                      if (isImageAttachment(a)) {
                        return (
                          <AttachmentThumb
                            key={a.id ?? i}
                            attachment={a}
                            onOpen={() => {
                              const idx = lightboxIndexByIdx.get(i);
                              setDraftLightboxIdx(idx !== undefined ? idx : 0);
                            }}
                            onRemove={() => removeAttachment(a.id)}
                          />
                        );
                      }
                      if (isVideoAttachment(a)) {
                        return (
                          <VideoDraftThumb
                            key={a.id ?? i}
                            attachment={a}
                            onRemove={() => removeAttachment(a.id)}
                          />
                        );
                      }
                      return (
                        <FileDraftChip
                          key={a.id ?? i}
                          attachment={a}
                          onRemove={() => removeAttachment(a.id)}
                        />
                      );
                    })}
                  </div>
                  {draftLightboxIdx !== null && readyLightboxImages.length > 0 && (
                    <ImageLightbox
                      images={readyLightboxImages}
                      initialIndex={draftLightboxIdx}
                      close={() => setDraftLightboxIdx(null)}
                    />
                  )}
                </>
              );
            })()}
          {!flow && reviewComments.length > 0 && (
            <div
              data-review-comments-strip="true"
              className="border-b border-[var(--border)]/70 px-3 pt-2.5 pb-2 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
                  <MessageSquareCode size={12} className="text-[var(--accent)] shrink-0" />
                  <span>Review comments · {reviewComments.length}</span>
                </span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => clearReviewComments(thread.id)}
                  className="text-[11px] text-[var(--text-muted)] hover:text-[var(--red)] transition-colors cursor-pointer"
                >
                  Clear all
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {reviewComments.map((comment) => {
                  const loc = `${reviewCommentBasename(comment.filePath)}:${formatReviewCommentRange(comment)}`;
                  const preview = comment.body.trim().replace(/\s+/g, " ");
                  return (
                    <div
                      key={comment.id}
                      title={`${comment.filePath}:${formatReviewCommentRange(comment)}\n${comment.body}`}
                      className="inline-flex max-w-[280px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-2 py-1 text-[11.5px] text-[var(--text-primary)]"
                    >
                      <span className="shrink-0 font-mono text-[11px] font-medium text-[var(--accent)]">
                        {loc}
                      </span>
                      {preview && (
                        <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
                          {preview}
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={`Remove review comment on ${loc}`}
                        title={`Remove comment on ${loc}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => removeReviewComment(thread.id, comment.id)}
                        className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--red)] cursor-pointer"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <InlineComposerEditor
            readOnly={!!flow?.disabled || !customAllowed}
            aria-expanded={triggerMenuOpen || undefined}
            aria-controls={triggerMenuOpen ? triggerMenuId : undefined}
            aria-activedescendant={triggerMenuOpen ? `${triggerMenuId}-opt-${activeIndex}` : undefined}
            onPasteFiles={(files, start, end) => {
              attach(files, { mode: "paste", start, end });
            }}
            onInlineImageRemoved={handleInlineImageRemoved}
            onSelectionChange={(el) => trackTrigger(el)}
            ref={textareaRef}
            value={draft}
            onFocus={() => {
              workspaceStore.setActivePane(paneId);
              workspaceStore.setVimMode("INSERT");
            }}
            onBlur={(e) => {
              setTrigger(null);
              if (
                workspaceStore.getState().vimMode === "INSERT" &&
                !isTextEditableElement(e.relatedTarget)
              ) {
                workspaceStore.setVimMode("NORMAL");
              }
            }}
            onChange={(nextDraft) => {
              setDraft(nextDraft);
              const el = textareaRef.current;
              if (el) trackTrigger(el);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (flow && e.key === "Enter" && e.repeat && !e.shiftKey) {
                e.preventDefault();
                return;
              }
              if (
                e.key === "Enter" &&
                (e.ctrlKey || e.metaKey) &&
                !e.shiftKey &&
                voiceState === "idle" &&
                !draft.trim() &&
                !attachments.length &&
                !flow && firstQueuedRunId
              ) {
                e.preventDefault();
                void workspaceStore.sendQueuedNow(thread.id, firstQueuedRunId);
                return;
              }
              if (triggerMenuOpen) {
                const key = e.key;
                const lower = key.toLowerCase();
                const isNavDown =
                  (key === "ArrowDown" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) ||
                  (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && lower === "n");
                const isNavUp =
                  (key === "ArrowUp" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) ||
                  (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && lower === "p");
                const isAccept =
                  (key === "Tab" || key === "Enter") &&
                  !e.shiftKey &&
                  !e.ctrlKey &&
                  !e.metaKey &&
                  !e.altKey;
                const isDismiss =
                  key === "Escape" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
                if (isNavDown) {
                  e.preventDefault();
                  e.stopPropagation();
                  setIndex((activeIndex + 1) % triggerItems.length);
                  return;
                }
                if (isNavUp) {
                  e.preventDefault();
                  e.stopPropagation();
                  setIndex((activeIndex - 1 + triggerItems.length) % triggerItems.length);
                  return;
                }
                if (isAccept) {
                  e.preventDefault();
                  e.stopPropagation();
                  acceptTriggerItem(triggerItems[activeIndex]);
                  return;
                }
                if (isDismiss) {
                  e.preventDefault();
                  e.stopPropagation();
                  setTrigger(null);
                  return;
                }
              }
              if (stashOpen && e.key === "Escape" && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                e.stopPropagation();
                setStashOpen(false);
                return;
              }
              if (
                (e.key === "Tab" || e.key === "ArrowRight") &&
                !e.shiftKey &&
                !e.ctrlKey &&
                !e.altKey &&
                !e.metaKey &&
                promptSuggestion
              ) {
                e.preventDefault();
                e.stopPropagation();
                if (!e.repeat) acceptPromptSuggestion();
                return;
              }

              if (e.key === "Escape" || (e.ctrlKey && e.key === "[")) {
                e.preventDefault();
                e.stopPropagation();
                if (e.key === "Escape" && promptSuggestion) dismissSuggestion();
                e.currentTarget.blur();
                workspaceStore.setVimMode("NORMAL");
                return;
              }
              if (
                e.key === "Enter" &&
                (e.altKey || ((e.ctrlKey || e.metaKey) && e.shiftKey)) &&
                running &&
                requiresModifier &&
                canSend &&
                !flow
              ) {
                e.preventDefault();
                void handleSend(!defaultSteer);
                return;
              }
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                (!requiresModifier || e.ctrlKey || e.metaKey)
              ) {
                e.preventDefault();
                void handleSend(
                  (e.ctrlKey || e.metaKey) && !requiresModifier
                    ? running && !defaultSteer
                    : defaultSteer,
                );
              }
            }}
            aria-label={flow ? "Answer" : "Message"}
            placeholder={
              flow ? !customAllowed ? "Choose an option above" :
                flow.question.options.length ? "Type your own answer, or leave this blank to use the selected option" : "Type your answer" :
              active && vimMode === "INSERT"
                ? requiresModifier
                  ? "Ctrl+Enter to send"
                  : running
                    ? defaultSteer
                      ? "Steer the current run or press Ctrl+Enter to queue"
                      : "Queue a message or press Ctrl+Enter to steer"
                    : "Ask anything, or type @, $, or /"
                : "Press i to compose…"
            }
            className={`block w-full ${
              isHero ? "min-h-[82px]" : "min-h-[62px]"
            } max-h-[min(32vh,320px)] [field-sizing:content] bg-transparent px-4 pt-3 pb-2 text-[15px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none resize-none`}
          />
          {attachments.some((a) => isAudioAttachment(a)) && (
            <div className="flex flex-wrap gap-2 px-4 pb-2">
              {attachments
                .filter((a) => isAudioAttachment(a))
                .map((a) => (
                  <AudioNote
                    key={a.id}
                    file={a}
                    remove={() => removeAttachment(a.id)}
                  />
                ))}
            </div>
          )}
          <div className="vi-compose-actions">
            <button
              type="button"
              hidden={!customAllowed}
              disabled={!!flow?.disabled}
              title="Attach files (images, video, audio, docs)"
              className="vi-tool"
              onClick={() => picker.current?.click()}
            >
              <Paperclip size={16} />
            </button>
            <button
              type="button"
              className="vi-tool vi-model"
              title={`Model and options (Space m) · ${modelDisplay.providerLabel} · ${modelDisplay.rawModelId || modelDisplay.modelLabel}`}
              onClick={() => workspaceStore.setActiveModal("models")}
            >
              <ProviderGlyph
                providerId={modelDisplay.providerId}
                driverKind={modelDisplay.driverKind}
                label={modelDisplay.providerLabel}
                size={15}
              />
              <span className="truncate">{modelDisplay.modelLabel}</span>
              {modelDisplay.effortLabel && (
                <span className="text-[var(--text-muted)] font-normal shrink-0">
                  {modelDisplay.effortLabel}
                </span>
              )}
              <ChevronDown className="shrink-0 opacity-70" size={12} />
            </button>
            {!isHero && (
              <>
                <PermissionMenu modes={available} current={currentMode} threadId={thread.id} />
                <button
                  type="button"
                  className="vi-tool"
                  title="Toggle plan mode (Space p)"
                  aria-pressed={thread.interactionMode === "plan"}
                  onClick={() =>
                    void workspaceStore.updateThread(thread.id, {
                      type: "interactionMode",
                      mode: thread.interactionMode === "plan" ? "default" : "plan",
                    })
                  }
                >
                  <ClipboardList size={14} /> Plan
                </button>
              </>
            )}
            {!flow && (() => {
              const hasDraftContent = Boolean(draft.trim()) || attachments.length > 0;
              return (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!hasDraftContent && stashedEntries.length === 0}
                    title={
                      hasDraftContent
                        ? "Stash prompt (:stash)"
                        : stashedEntries.length === 1
                          ? "Restore stashed prompt (:pop)"
                          : stashedEntries.length > 1
                            ? "View prompt stash (:pop)"
                            : "Stash prompt (:stash)"
                    }
                    aria-label={
                      hasDraftContent
                        ? "Stash prompt"
                        : stashedEntries.length === 1
                          ? "Restore stashed prompt"
                          : "Prompt stash"
                    }
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      if (hasDraftContent) {
                        handleStashPrompt();
                      } else if (stashedEntries.length === 1) {
                        handlePopStash(stashedEntries[0]!.id);
                      } else if (stashedEntries.length > 1) {
                        setStashOpen((open) => !open);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 h-8 rounded-lg border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    {hasDraftContent ? <BookmarkPlus size={14} /> : <Bookmark size={14} />}
                  </button>
                  {stashedEntries.length > 0 && (
                    <button
                      type="button"
                      aria-expanded={stashOpen}
                      aria-label={`Open prompt stash (${stashedEntries.length})`}
                      title={`View prompt stash (${stashedEntries.length})`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setStashOpen((open) => !open)}
                      className={`inline-flex items-center justify-center min-w-[22px] px-1.5 h-6 rounded-full border font-mono text-[10.5px] leading-none transition-colors cursor-pointer ${
                        stashOpen
                          ? "border-[var(--accent)]/70 bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      {stashedEntries.length}
                    </button>
                  )}
                </div>
              );
            })()}
            <div className="ml-auto flex items-center gap-1.5">
              {flow && flow.index > 0 && (
                <button type="button" className="vi-tool" disabled={questionDisabled} onClick={() => moveQuestion(-1)}>Back</button>
              )}
              {running && !flow && !sideChatDraft && (
                <button
                  type="button"
                  className="vi-tool disabled:opacity-50"
                  title={defaultSteer ? "Queue message" : "Steer current run"}
                  disabled={!canSend}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void handleSend(!defaultSteer)}
                >
                  {defaultSteer ? "Queue" : "Steer"}
                </button>
              )}
              {(running || hasInterruptibleRun || pendingStopRequest) && (
                <button
                  type="button"
                  disabled={pendingStopRequest}
                  onClick={() => {
                    if (running) setStopClickedRunId(activeRunId ?? "active");
                    void workspaceStore.stopThread(thread.id);
                  }}
                  title="Stop run (S)"
                  className="inline-flex items-center gap-1 px-2 h-8 rounded-lg bg-[var(--red-soft)] text-[var(--red)] hover:opacity-90 cursor-pointer disabled:opacity-60"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  {pendingStopRequest ? "Stopping…" : "Stop"}
                </button>
              )}
              {showForceStop && (
                <button
                  type="button"
                  disabled={forceStopping}
                  onClick={() => {
                    if (forceStopping) return;
                    setForceStopping(true);
                    void workspaceStore
                      .forceStopThread(thread.id, activeRunId ?? undefined)
                      .finally(() => setForceStopping(false));
                  }}
                  title="Force stop unresponsive run"
                  className="inline-flex items-center gap-1 px-2 h-8 rounded-lg border border-[var(--red)] bg-[var(--red)] text-[var(--bg-status)] font-semibold hover:opacity-90 cursor-pointer disabled:opacity-60"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  {forceStopping ? "Force stopping…" : "Force stop"}
                </button>
              )}
              <button
                type="button"
                title={
                  voiceState === "recording"
                    ? "Stop recording (Alt+v) · Esc discards"
                    : voiceState === "transcribing"
                      ? "Transcribing..."
                      : rawEnabled
                        ? "Record voice note (Alt+v)"
                        : "Voice dictation (Alt+v)"
                }
                hidden={!customAllowed}
                disabled={flow?.disabled || voiceState === "transcribing" || voiceState === "starting"}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void toggleVoiceDictation()}
                className={`inline-flex items-center gap-1 px-2 h-8 rounded-lg border transition-colors cursor-pointer ${
                  voiceState === "recording"
                    ? "bg-[var(--red-soft)] border-[var(--red)] text-[var(--red)]"
                    : voiceState === "transcribing"
                      ? "bg-[var(--accent-soft)] border-[var(--accent)]/60 text-[var(--accent)]"
                      : "border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {voiceState === "transcribing" ? (
                  <LoaderCircle className="w-3 h-3 animate-spin" />
                ) : voiceState === "recording" ? (
                  <>
                    <Square size={10} fill="currentColor" />
                    <span>{voiceSecs}s</span>
                  </>
                ) : (
                  <Mic className="w-3.5 h-3.5" />
                )}
              </button>
              {sideChatDraft && !flow && !sending ? (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg bg-[var(--accent)] text-[var(--bg-status)] font-semibold text-xs hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  title="Send in a new side chat (Enter)"
                  disabled={!sideChatAvailable}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void handleSend(false)}
                >
                  <GitFork size={13} />
                  <span>Side chat</span>
                </button>
              ) : !sending && !flow && !running ? (
                <button
                  type="button"
                  title="Send message (Enter)"
                  aria-label="Send message"
                  disabled={!canSend}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void handleSend()}
                  className="inline-flex size-8 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--bg-status)] disabled:text-[var(--text-muted)] disabled:bg-[var(--bg-hover)] hover:opacity-90 transition-colors cursor-pointer"
                >
                  <ArrowUp size={16} strokeWidth={2.4} />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canSend}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void handleSend()}
                  className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg bg-[var(--accent)] text-[var(--bg-status)] font-semibold disabled:text-[var(--text-muted)] disabled:bg-[var(--bg-hover)] hover:opacity-90 transition-colors cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  {sending
                    ? "Sending…"
                    : flow
                      ? flow.last
                        ? prompt?.questions.length === 1
                          ? "Submit answer"
                          : "Submit answers"
                        : "Next"
                      : defaultSteer
                        ? "Steer"
                        : "Queue"}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

function isImageAttachment(a: TurnItemAttachment | ChatAttachmentInput): boolean {
  if ("type" in a && a.type === "image") return true;
  if (a.mimeType?.startsWith("image/")) return true;
  return Boolean(a.dataUrl?.startsWith("data:image/"));
}

function VideoDraftThumb({
  attachment,
  onRemove,
}: {
  attachment: TurnItemAttachment | ChatAttachmentInput;
  onRemove?: () => void;
}) {
  const directSrc =
    ("previewUrl" in attachment && attachment.previewUrl) ||
    ("url" in attachment && attachment.url) ||
    attachment.dataUrl ||
    ("path" in attachment && attachment.path && /^(https?:|data:|blob:)/i.test(attachment.path)
      ? attachment.path
      : undefined);
  const name = attachment.name || ("path" in attachment && attachment.path) || "video.mp4";
  const sizeLabel = formatFileBytes(attachment.sizeBytes);
  return (
    <div
      className="relative shrink-0 group/att"
      title={sizeLabel ? `${name} (${sizeLabel})` : name}
    >
      <div className="relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl border border-[var(--border)] bg-black/50">
        {directSrc ? (
          <video
            muted
            playsInline
            preload="metadata"
            src={directSrc}
            className="h-full w-full object-cover"
          />
        ) : (
          <Film size={20} className="text-[var(--text-muted)]" />
        )}
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
          <span className="flex size-6 items-center justify-center rounded-full bg-black/65 text-white shadow">
            <Play size={11} className="translate-x-[0.5px] fill-current" />
          </span>
        </span>
      </div>
      {onRemove && (
        <button
          type="button"
          title={`Remove ${name}`}
          aria-label={`Remove ${name}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="absolute -top-1.5 -right-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:border-[var(--red)] hover:text-[var(--red)] shadow-sm cursor-pointer"
        >
          <X size={11} />
        </button>
      )}
    </div>
  );
}

function FileDraftChip({
  attachment,
  onRemove,
}: {
  attachment: TurnItemAttachment | ChatAttachmentInput;
  onRemove?: () => void;
}) {
  const name = attachment.name || ("path" in attachment && attachment.path) || "Attachment";
  const sizeLabel = formatFileBytes(attachment.sizeBytes);
  return (
    <div
      title={sizeLabel ? `${name} (${sizeLabel})` : name}
      className="inline-flex max-w-[240px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] shadow-sm"
    >
      <FileText size={14} className="shrink-0 text-[var(--accent)]" />
      <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
      {sizeLabel && (
        <span className="shrink-0 font-mono text-[10.5px] text-[var(--text-muted)]">
          {sizeLabel}
        </span>
      )}
      {onRemove && (
        <button
          type="button"
          title={`Remove ${name}`}
          aria-label={`Remove ${name}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--red)] cursor-pointer"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}

function AttachmentThumb({
  attachment,
  onOpen,
  onRemove,
  onResolved,
}: {
  attachment: TurnItemAttachment | ChatAttachmentInput;
  onOpen?: (src: string) => void;
  onRemove?: () => void;
  onResolved?: (src: string | null) => void;
}) {
  const directSrc =
    attachment.dataUrl ||
    ("previewUrl" in attachment && attachment.previewUrl) ||
    ("url" in attachment && attachment.url) ||
    ("path" in attachment && attachment.path && /^(https?:|data:|blob:)/i.test(attachment.path)
      ? attachment.path
      : undefined);
  const [resolved, setResolved] = useState<string | null | undefined>(directSrc);
  const onResolvedRef = useRef(onResolved);
  onResolvedRef.current = onResolved;
  const name = attachment.name || ("path" in attachment && attachment.path) || "image.png";

  useEffect(() => {
    if (directSrc) {
      setResolved(directSrc);
      onResolvedRef.current?.(directSrc);
      return;
    }
    if (!attachment.id) {
      setResolved(undefined);
      return;
    }
    let live = true;
    setResolved(undefined);
    const req = workspaceStore.getBackend()?.createAssetUrl({
      _tag: "attachment",
      attachmentId: attachment.id,
      fileName: attachment.name,
      mimeType: attachment.mimeType,
      disposition: "inline",
    });
    void Promise.resolve(req)
      .catch(() => null)
      .then((url) => {
        if (!live) return;
        const next = url || null;
        setResolved(next);
        onResolvedRef.current?.(next);
      });
    return () => {
      live = false;
    };
  }, [directSrc, attachment.id, attachment.name, attachment.mimeType]);

  return (
    <div className="relative shrink-0 group/att">
      <button
        type="button"
        title={resolved ? `Open ${name}` : name}
        aria-label={`Open ${name}`}
        disabled={!resolved}
        onClick={(e) => {
          e.stopPropagation();
          if (resolved) onOpen?.(resolved);
        }}
        className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] hover:border-[var(--accent)]/70 transition-colors cursor-zoom-in disabled:cursor-default"
      >
        {resolved ? (
          <img
            src={resolved}
            alt={name}
            className="h-full w-full object-cover"
            onError={() => {
              setResolved(null);
              onResolvedRef.current?.(null);
            }}
          />
        ) : (
          <span className="px-1 text-center text-[10px] text-[var(--text-muted)] truncate">
            {resolved === null ? "Unavailable" : "Loading…"}
          </span>
        )}
      </button>
      {onRemove && (
        <button
          type="button"
          title={`Remove ${name}`}
          aria-label={`Remove ${name}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="absolute -top-1.5 -right-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:border-[var(--red)] hover:text-[var(--red)] shadow-sm cursor-pointer"
        >
          <X size={11} />
        </button>
      )}
    </div>
  );
}

interface EditableQueuedAttachment {
  readonly key: string;
  readonly attachment: TurnItemAttachment | ChatAttachmentInput;
  readonly reading?: boolean;
}

const QueuedBubble = React.memo(function QueuedBubble({
  threadId,
  paneId,
  active,
  rowIndex,
  selected,
  qm,
  first,
  index,
  total,
  moveUpBeforeRunId,
  moveDownBeforeRunId,
  onReorder,
}: {
  threadId: string;
  paneId: "primary" | "secondary";
  active: boolean;
  rowIndex: number;
  selected: boolean;
  qm: QueuedMessageView;
  first: boolean;
  index: number;
  total: number;
  moveUpBeforeRunId?: string;
  moveDownBeforeRunId?: string | null;
  onReorder: (runId: string, beforeRunId: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [editAttachments, setEditAttachments] = useState<EditableQueuedAttachment[]>([]);
  const [saving, setSaving] = useState(false);
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const editPickerRef = useRef<HTMLInputElement>(null);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);
  const editReadersRef = useRef<Map<string, FileReader>>(new Map());
  const editBlobUrlsRef = useRef<Set<string>>(new Set());

  const abortEditReaders = useCallback(() => {
    for (const reader of editReadersRef.current.values()) {
      try {
        reader.abort();
      } catch {
        // ignore
      }
    }
    editReadersRef.current.clear();
  }, []);

  const releaseAllEditBlobUrls = useCallback(() => {
    for (const url of editBlobUrlsRef.current) releaseBlobUrl(url);
    editBlobUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      abortEditReaders();
      releaseAllEditBlobUrls();
    };
  }, [abortEditReaders, releaseAllEditBlobUrls]);

  const editQueuedRequest = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().editQueuedRequest,
  );

  const startEditing = useCallback(() => {
    abortEditReaders();
    releaseAllEditBlobUrls();
    setEditDraft(qm.text);
    setEditAttachments(
      (Array.isArray(qm.attachments) ? qm.attachments : []).map((att, idx) => ({
        key: att.id ?? `existing-${idx}`,
        attachment: att,
      })),
    );
    setEditing(true);
    workspaceStore.setActivePane(paneId);
    workspaceStore.setItemCursor(paneId, rowIndex);
    workspaceStore.setVimMode("INSERT");
    requestAnimationFrame(() => {
      const el = editTextareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }, [abortEditReaders, releaseAllEditBlobUrls, qm.text, qm.attachments, paneId, rowIndex]);

  const cancelEditing = () => {
    abortEditReaders();
    releaseAllEditBlobUrls();
    setEditAttachments([]);
    setEditing(false);
    workspaceStore.setVimMode("NORMAL");
  };

  useEffect(() => {
    if (
      !active ||
      !editQueuedRequest ||
      editQueuedRequest.threadId !== threadId ||
      editQueuedRequest.runId !== qm.runId ||
      (editQueuedRequest.paneId && editQueuedRequest.paneId !== paneId) ||
      workspaceStore.getState().editQueuedRequest?.nonce !== editQueuedRequest.nonce
    ) {
      return;
    }
    workspaceStore.clearEditQueuedRequest(editQueuedRequest.nonce);
    startEditing();
  }, [active, paneId, editQueuedRequest, threadId, qm.runId, startEditing]);

  const attachFilesToEdit = (files: File[]) => {
    for (const file of files) {
      const id = crypto.randomUUID?.() ?? `qatt-${++attachmentSequence}`;
      const key = `new-${id}`;
      const mimeType = file.type || "application/octet-stream";
      if (!isSupportedPersistedImage(file)) {
        const previewUrl =
          mimeType.startsWith("image/") || mimeType.startsWith("video/")
            ? URL.createObjectURL(file)
            : undefined;
        if (previewUrl) {
          retainBlobUrl(previewUrl);
          editBlobUrlsRef.current.add(previewUrl);
        }
        setEditAttachments((prev) => [
          ...prev,
          {
            key,
            reading: false,
            attachment: {
              id,
              name: file.name || "attachment",
              mimeType,
              sizeBytes: file.size,
              file,
              previewUrl,
            },
          },
        ]);
        continue;
      }
      setEditAttachments((prev) => [
        ...prev,
        {
          key,
          reading: true,
          attachment: { id, name: file.name || "image.png", mimeType, sizeBytes: file.size },
        },
      ]);
      const reader = new FileReader();
      editReadersRef.current.set(key, reader);
      reader.onload = () => {
        if (editReadersRef.current.get(key) === reader) editReadersRef.current.delete(key);
        const dataUrl = String(reader.result);
        setEditAttachments((prev) =>
          prev.map((entry) =>
            entry.key === key
              ? { ...entry, reading: false, attachment: { ...entry.attachment, dataUrl } }
              : entry,
          ),
        );
      };
      reader.onerror = () => {
        if (editReadersRef.current.get(key) === reader) editReadersRef.current.delete(key);
        setEditAttachments((prev) => prev.filter((entry) => entry.key !== key));
        workspaceStore.pushToast("Could not read " + file.name, "error");
      };
      reader.onabort = () => {
        if (editReadersRef.current.get(key) === reader) editReadersRef.current.delete(key);
      };
      reader.readAsDataURL(file);
    }
  };

  const removeEditAttachment = (key: string) => {
    const reader = editReadersRef.current.get(key);
    if (reader) {
      editReadersRef.current.delete(key);
      try {
        reader.abort();
      } catch {
        // ignore
      }
    }
    setEditAttachments((prev) => {
      const found = prev.find((x) => x.key === key);
      if (found && "previewUrl" in found.attachment) {
        const url = found.attachment.previewUrl;
        if (url && editBlobUrlsRef.current.delete(url)) releaseBlobUrl(url);
      }
      return prev.filter((x) => x.key !== key);
    });
  };

  const hasPendingRead = editAttachments.some((entry) => entry.reading);
  const canSave = !saving && !hasPendingRead && (Boolean(editDraft.trim()) || editAttachments.length > 0);

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const ok = await workspaceStore.editQueuedRun(threadId, qm.runId, editDraft, {
        messageId: qm.messageId,
        attachments: editAttachments.map((entry) => entry.attachment),
      });
      if (ok) {
        abortEditReaders();
        releaseAllEditBlobUrls();
        setEditing(false);
        if (document.activeElement === editTextareaRef.current) {
          workspaceStore.setVimMode("NORMAL");
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const displayedItems: Array<{ key: string; attachment: TurnItemAttachment | ChatAttachmentInput }> = editing
    ? editAttachments
    : (Array.isArray(qm.attachments) ? qm.attachments : []).map((att, idx) => ({ key: att.id ?? `view-${idx}`, attachment: att }));

  const galleryImages: LightboxImage[] = [];
  const lightboxIndexByKey = new Map<string, number>();
  for (const { key, attachment } of displayedItems) {
    if (!isImageAttachment(attachment)) continue;
    const src =
      resolvedUrls[key] ||
      attachment.dataUrl ||
      ("path" in attachment && attachment.path && /^(https?:|data:)/i.test(attachment.path)
        ? attachment.path
        : undefined);
    if (src) {
      lightboxIndexByKey.set(key, galleryImages.length);
      galleryImages.push({ src, alt: attachment.name || "image.png" });
    }
  }

  return (
    <div
      data-item-id={`queued:${qm.runId}`}
      data-nav-row={rowIndex}
      data-queued-run-id={qm.runId}
      data-selected={selected ? "true" : undefined}
      onClick={() => {
        workspaceStore.setActivePane(paneId);
        workspaceStore.setItemCursor(paneId, rowIndex);
      }}
      onDragOver={(e) => {
        if (!editing) return;
        if (Array.from(e.dataTransfer.types).includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!editing) return;
        const files = Array.from(e.dataTransfer.files);
        if (files.length) {
          e.preventDefault();
          attachFilesToEdit(files);
        }
      }}
    >
      <div
        className={`ml-auto ${editing ? "w-full" : "w-fit"} max-w-[82%] rounded-2xl border border-dashed px-4 py-2.5 text-[14px] leading-relaxed text-[var(--text-primary)] transition-colors ${
          selected
            ? "border-[var(--border-focus)] ring-1 ring-[var(--border-focus)] bg-[var(--accent-soft)]/15"
            : "border-[var(--border)] bg-[var(--bg-panel)]/45"
        }`}
      >
        {displayedItems.length > 0 && (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {displayedItems.map(({ key, attachment }) => {
              if (isAudioAttachment(attachment)) {
                return (
                  <AudioNote
                    key={key}
                    file={attachment}
                    remove={editing ? () => removeEditAttachment(key) : undefined}
                  />
                );
              }
              if (isImageAttachment(attachment)) {
                return (
                  <AttachmentThumb
                    key={key}
                    attachment={attachment}
                    onResolved={(src) => {
                      if (!src) return;
                      setResolvedUrls((prev) => (prev[key] === src ? prev : { ...prev, [key]: src }));
                    }}
                    onOpen={() => {
                      const idx = lightboxIndexByKey.get(key);
                      setLightboxIdx(idx !== undefined ? idx : 0);
                    }}
                    onRemove={editing ? () => removeEditAttachment(key) : undefined}
                  />
                );
              }
              if (isVideoAttachment(attachment)) {
                return (
                  <VideoDraftThumb
                    key={key}
                    attachment={attachment}
                    onRemove={editing ? () => removeEditAttachment(key) : undefined}
                  />
                );
              }
              return (
                <FileDraftChip
                  key={key}
                  attachment={attachment}
                  onRemove={editing ? () => removeEditAttachment(key) : undefined}
                />
              );
            })}
          </div>
        )}
        {editing ? (
          <>
            <input
              ref={editPickerRef}
              hidden
              type="file"
              multiple
              onChange={(e) => {
                attachFilesToEdit(Array.from(e.target.files ?? []));
                e.target.value = "";
                requestAnimationFrame(() => {
                  const el = editTextareaRef.current;
                  if (el) {
                    el.focus();
                    workspaceStore.setVimMode("INSERT");
                  }
                });
              }}
            />
            <textarea
              ref={editTextareaRef}
              autoFocus
              aria-label="Edit queued message"
              className="w-full min-h-[56px] resize-y bg-transparent outline-none"
              value={editDraft}
              disabled={saving}
              onFocus={() => workspaceStore.setVimMode("INSERT")}
              onBlur={(e) => {
                if (
                  workspaceStore.getState().vimMode === "INSERT" &&
                  !isTextEditableElement(e.relatedTarget)
                ) {
                  workspaceStore.setVimMode("NORMAL");
                }
              }}
              onChange={(e) => setEditDraft(e.target.value)}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData.files);
                if (files.length) {
                  e.preventDefault();
                  attachFilesToEdit(files);
                }
              }}
              onKeyDown={(e) => {
                if (
                  ((e.metaKey || e.ctrlKey) && e.key === ",") ||
                  (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "v")
                ) {
                  return;
                }
                e.stopPropagation();
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape" || (e.ctrlKey && e.key === "[")) {
                  e.preventDefault();
                  cancelEditing();
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void save();
                }
              }}
            />
            <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
              <button
                type="button"
                title="Attach files (images, video, audio, docs)"
                aria-label="Attach files to queued message"
                disabled={saving}
                className={pill}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editPickerRef.current?.click()}
              >
                <Paperclip size={13} />
                <span>Attach</span>
              </button>
              <div className="flex items-center gap-2">
                <button type="button" className={pill} disabled={!canSave} onClick={() => void save()}>
                  {saving ? "Saving…" : "Save (Enter)"}
                </button>
                <button type="button" className={pill} disabled={saving} onClick={cancelEditing}>
                  Cancel (Esc)
                </button>
              </div>
            </div>
          </>
        ) : (
          qm.text ? <div className="whitespace-pre-wrap break-words">{qm.text}</div> : null
        )}
      </div>
      {!editing && (
        <div className="mt-1 flex items-center justify-end gap-2 text-[11.5px] text-[var(--text-muted)]">
          {total > 1 && (
            <>
              <button
                type="button"
                disabled={index === 0 || moveUpBeforeRunId === undefined}
                aria-label="Move queued message up"
                title="Move queued message up"
                className="hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                onClick={(e) => {
                  e.stopPropagation();
                  if (moveUpBeforeRunId !== undefined) onReorder(qm.runId, moveUpBeforeRunId);
                }}
              >
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                disabled={index === total - 1 || moveDownBeforeRunId === undefined}
                aria-label="Move queued message down"
                title="Move queued message down"
                className="hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                onClick={(e) => {
                  e.stopPropagation();
                  if (moveDownBeforeRunId !== undefined) onReorder(qm.runId, moveDownBeforeRunId);
                }}
              >
                <ArrowDown size={13} />
              </button>
            </>
          )}
          <button
            type="button"
            title="Send now / steer (Ctrl+Enter in Normal or empty Composer)"
            className="hover:text-[var(--text-primary)] cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              void workspaceStore.sendQueuedNow(threadId, qm.runId);
            }}
          >
            ↑ Send now {first && <kbd className="ml-1 opacity-75">Ctrl ↵</kbd>}
          </button>
          <button
            type="button"
            aria-label="Edit queued message"
            title="Edit queued message (Enter)"
            className="hover:text-[var(--text-primary)] cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              startEditing();
            }}
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            aria-label="Cancel queued message"
            title="Cancel queued message"
            className="hover:text-[var(--red)] cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              void workspaceStore.cancelQueuedRun(threadId, qm.runId);
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {lightboxIdx !== null && galleryImages.length > 0 && (
        <ImageLightbox
          images={galleryImages}
          initialIndex={lightboxIdx}
          close={() => setLightboxIdx(null)}
        />
      )}
    </div>
  );
});
