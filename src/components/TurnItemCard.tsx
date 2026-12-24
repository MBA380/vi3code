import {AudioNote} from "./AudioNote";
import React from "react";
import { mediaKind } from "./workspaceMedia";
import { ImageLightbox, MediaLink, Media, RichMarkdown, type LightboxImage } from "./RichMarkdown";
import {
  extractHtmlRenderRef,
  extractMcpAppRef,
  extractToolOutputImages,
} from "./htmlRenderRef";

const LazyHtmlRenderCard = React.lazy(() =>
  import("./HtmlRenderCard").then((m) => ({ default: m.HtmlRenderCard })),
);
const LazyMcpAppCard = React.lazy(() =>
  import("./HtmlRenderCard").then((m) => ({ default: m.McpAppCard })),
);
import { workspaceStore } from "../state/store";
import { formatMessageTimestamp, isSecretRequestPending } from "./transcriptRows";
import {
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Copy,
  ClipboardList,
  Download,
  FileAudio,
  FileCode2,
  FileSearch,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Info,
  LoaderCircle,
  RotateCcw,
  Square,
  ShieldAlert,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";
import type {
  ApprovalDecision,
  UserInputQuestion,
  CheckpointTurnItem,
  TurnItem,
  TurnItemAttachment,
  AssetResourceRequest,
  SecretRequestTurnItem,
} from "../protocol/types";

interface TurnItemCardProps {
  readonly item: TurnItem;
  readonly checkpoint?: CheckpointTurnItem;
  readonly timestampFormat?: "locale" | "12-hour" | "24-hour";
  readonly nowMs?: number;
  readonly selected: boolean;
  readonly expanded: boolean;
  readonly compact?: boolean;
  readonly onSelect: () => void;
  readonly onToggleExpand: () => void;
  readonly threadId: string;
  readonly cwd: string;
  readonly onOpenThread?: (id: string, split?: boolean) => void;
  readonly onImplementPlan?: (markdown: string) => void | Promise<unknown>;
  readonly onRollbackCheckpoint?: (
    scopeId: string,
    checkpointId: string,
  ) => void;
  readonly onApprove?: (
    requestId: string,
    decision: ApprovalDecision,
    feedback?: string,
  ) => void;
}

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "radio",
  "range",
  "file",
  "submit",
  "reset",
  "image",
  "hidden",
  "color",
]);

export function isTextEditableElement(el: EventTarget | null): boolean {
  if (!el || typeof HTMLElement === "undefined" || !(el instanceof HTMLElement)) {
    return false;
  }
  if (el.isContentEditable) return true;
  const tag = el.tagName.toLowerCase();
  if (tag === "textarea") return true;
  if (tag === "input") {
    const type = ((el as HTMLInputElement).type || "text").toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

const action =
  "rounded border border-[var(--border)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] px-2 py-1 text-xs disabled:opacity-40";
const inputProps = {
  className: action + " w-full",
  onFocus: () => workspaceStore.setVimMode("INSERT"),
  onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
    if (!isTextEditableElement(e.relatedTarget)) {
      workspaceStore.setVimMode("NORMAL");
    }
  },
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") e.currentTarget.blur();
  },
};

function assetResourceKey(resource: AssetResourceRequest): string {
  switch (resource._tag) {
    case "attachment":
      return `att:${resource.attachmentId}:${resource.renderIntent ?? ""}:${resource.disposition ?? ""}:${resource.fileName ?? ""}:${resource.mimeType ?? ""}:${resource.mcpAppDocumentId ?? ""}`;
    case "tool-output-image":
      return `tool:${resource.threadId}:${resource.itemId}:${resource.index}`;
    case "media-file":
      return `media:${resource.threadId}:${resource.path}`;
    case "workspace-file":
      return `ws:${resource.threadId}:${resource.path}`;
  }
}

function AssetImage({
  resource,
  title,
  fallback,
  onOpen,
  onResolved,
}: {
  resource: AssetResourceRequest;
  title: string;
  fallback?: string;
  onOpen?: (src: string) => void;
  onResolved?: (src: string | null) => void;
}) {
  const [url, setUrl] = React.useState<string | null>();
  const [zoom, setZoom] = React.useState(false);
  const onResolvedRef = React.useRef(onResolved);
  onResolvedRef.current = onResolved;
  const key = assetResourceKey(resource);
  React.useEffect(() => {
    let active = true;
    setUrl(undefined);
    const request = workspaceStore.getBackend()?.createAssetUrl(resource);
    void Promise.resolve(request)
      .catch(() => null)
      .then((src) => {
        if (!active) return;
        const resolved = src || fallback || null;
        setUrl(resolved);
        onResolvedRef.current?.(resolved);
      });
    return () => {
      active = false;
    };
  }, [key, fallback]);
  if (!url)
    return (
      <span className="text-xs">
        {title} · {url === null ? "unavailable" : "loading…"}
      </span>
    );
  return (
    <>
      <button
        type="button"
        className="cursor-zoom-in"
        onClick={(e) => {
          e.stopPropagation();
          if (onOpen) onOpen(url);
          else setZoom(true);
        }}
      >
        <img
          src={url}
          alt={title}
          className="max-h-56 max-w-full rounded object-contain"
          onError={() => {
            const next = (url !== fallback && fallback) || null;
            setUrl(next);
            onResolvedRef.current?.(next);
          }}
        />
      </button>
      {zoom && (
        <ImageLightbox images={[{ src: url, alt: title }]} close={() => setZoom(false)} />
      )}
    </>
  );
}

function formatAttachmentSize(bytes?: number): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function directAttachmentUrl(a: TurnItemAttachment): string | undefined {
  return (
    a.url ||
    a.dataUrl ||
    (a.path && /^(https?:|data:|blob:)/i.test(a.path) ? a.path : undefined)
  );
}

function useResolvedAttachmentUrl(a: TurnItemAttachment): string | null | undefined {
  const fallback = directAttachmentUrl(a);
  const [url, setUrl] = React.useState<string | null | undefined>(fallback);
  const attachmentId = a.id;
  const fileName = a.name;
  const mimeType = a.mimeType;
  React.useEffect(() => {
    if (!attachmentId) {
      setUrl(fallback ?? null);
      return;
    }
    let active = true;
    setUrl(fallback);
    const request = workspaceStore.getBackend()?.createAssetUrl({
      _tag: "attachment",
      attachmentId,
      fileName,
      mimeType,
      disposition: "inline",
    });
    void Promise.resolve(request)
      .catch(() => null)
      .then((src) => {
        if (!active) return;
        setUrl(src || fallback || null);
      });
    return () => {
      active = false;
    };
  }, [attachmentId, fileName, mimeType, fallback]);
  return url;
}

function AssetVideo({ attachment }: { attachment: TurnItemAttachment }) {
  const url = useResolvedAttachmentUrl(attachment);
  const title = attachment.name || attachment.path || "Video";
  const sizeLabel = formatAttachmentSize(attachment.sizeBytes);
  if (!url) {
    return (
      <span className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs text-[var(--text-secondary)]">
        <Film size={14} className="shrink-0 text-[var(--accent)]" />
        <span className="truncate max-w-[220px]">{title}</span>
        <span className="text-[var(--text-muted)]">· {url === null ? "unavailable" : "loading…"}</span>
      </span>
    );
  }
  return (
    <div className="flex flex-col gap-1 max-w-full">
      <video
        controls
        playsInline
        preload="metadata"
        src={url}
        aria-label={title}
        className="max-h-64 max-w-full rounded-xl border border-[var(--border)] bg-black/40"
      />
      <div className="flex items-center gap-1.5 px-1 text-[11px] text-[var(--text-muted)]">
        <Film size={12} className="shrink-0" />
        <span className="truncate max-w-[280px]">{title}</span>
        {sizeLabel && <span className="shrink-0 font-mono">· {sizeLabel}</span>}
      </div>
    </div>
  );
}

function AssetFileCard({ attachment }: { attachment: TurnItemAttachment }) {
  const url = useResolvedAttachmentUrl(attachment);
  const title = attachment.name || attachment.path || "Attachment";
  const sizeLabel = formatAttachmentSize(attachment.sizeBytes);
  const isVideo = attachment.mimeType?.startsWith("video/");
  const Icon = isVideo ? Film : attachment.mimeType?.startsWith("audio/") ? FileAudio : FileText;
  const content = (
    <>
      <Icon size={15} className="shrink-0 text-[var(--accent)]" />
      <span className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">{title}</span>
      {sizeLabel && <span className="shrink-0 font-mono text-[10.5px] text-[var(--text-muted)]">{sizeLabel}</span>}
      {url && <Download size={12} className="shrink-0 text-[var(--text-muted)]" />}
    </>
  );
  if (url) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        download={attachment.name}
        onClick={(e) => e.stopPropagation()}
        className="inline-flex max-w-[300px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs hover:border-[var(--accent)]/60 hover:bg-[var(--bg-hover)] transition-colors"
      >
        {content}
      </a>
    );
  }
  return (
    <span className="inline-flex max-w-[300px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs">
      {content}
    </span>
  );
}

const INLINE_REF_RE = /\[(Image|File):\s*([^;\]]+?)(?:;\s*ref=[^\]]+)?\]/g;

function renderUserMessageText(text: string): React.ReactNode {
  if (!text || (!text.includes("[Image:") && !text.includes("[File:"))) return text;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  INLINE_REF_RE.lastIndex = 0;
  while ((match = INLINE_REF_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const kind = match[1];
    const name = match[2]!.trim();
    const ext = name.toLowerCase();
    const isImg = kind === "Image" || /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/.test(ext);
    const isVid = !isImg && /\.(mp4|mov|webm|mkv|avi|m4v)$/.test(ext);
    const isAud = !isImg && !isVid && /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(ext);
    const Icon = isImg ? ImageIcon : isVid ? Film : isAud ? FileAudio : FileText;
    nodes.push(
      <span
        key={`ref-${match.index}`}
        title={match[0]}
        className="inline-flex items-center gap-1 align-middle mx-0.5 rounded-md border border-[var(--border)] bg-[var(--bg-panel)]/90 px-1.5 py-0.5 text-[12px] font-medium text-[var(--text-secondary)] max-w-[260px]"
      >
        <Icon size={12} className="shrink-0 text-[var(--accent)]" />
        <span className="truncate">{name}</span>
      </span>,
    );
    lastIndex = match.index + match[0].length;
  }
  if (nodes.length === 0) return text;
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function AttachmentGallery({
  threadId,
  attachments,
}: {
  threadId: string;
  attachments: readonly TurnItemAttachment[];
}) {
  const [resolvedUrls, setResolvedUrls] = React.useState<Record<number, string>>({});
  const [lightboxIdx, setLightboxIdx] = React.useState<number | null>(null);
  const imageEntries = attachments
    .map((a, i) => ({ a, i, title: a.name || a.path || "Image" }))
    .filter(({ a }) => a.type === "image" || a.mimeType?.startsWith("image/"));
  const galleryImages: LightboxImage[] = [];
  const lightboxIndexByAttachmentIdx = new Map<number, number>();
  for (const { a, i, title } of imageEntries) {
    const src = resolvedUrls[i] || directAttachmentUrl(a);
    if (src) {
      lightboxIndexByAttachmentIdx.set(i, galleryImages.length);
      galleryImages.push({ src, alt: title });
    }
  }

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {attachments.map((a, i) => {
        if (a.mimeType?.startsWith("audio/")) return <AudioNote key={a.id ?? i} file={a}/>;
        if (a.mimeType?.startsWith("video/")) return <AssetVideo key={a.id ?? i} attachment={a} />;
        const title = a.name || a.path || "Attachment";
        if (a.type === "image" || a.mimeType?.startsWith("image/")) {
          const fallback = directAttachmentUrl(a);
          if (a.id)
            return (
              <AssetImage
                key={a.id}
                title={title}
                fallback={fallback}
                resource={{
                  _tag: "attachment",
                  attachmentId: a.id,
                  fileName: a.name,
                  mimeType: a.mimeType,
                  disposition: "inline",
                }}
                onResolved={(src) => {
                  if (!src) return;
                  setResolvedUrls((prev) => (prev[i] === src ? prev : { ...prev, [i]: src }));
                }}
                onOpen={() => {
                  const idx = lightboxIndexByAttachmentIdx.get(i);
                  setLightboxIdx(idx !== undefined ? idx : 0);
                }}
              />
            );
          if (a.path)
            return (
              <Media key={i} threadId={threadId} src={a.path} alt={title} />
            );
        }
        return <AssetFileCard key={a.id ?? i} attachment={a} />;
      })}
      {lightboxIdx !== null && galleryImages.length > 0 && (
        <ImageLightbox
          images={galleryImages}
          initialIndex={lightboxIdx}
          close={() => setLightboxIdx(null)}
        />
      )}
    </div>
  );
}

function SecretRequest({
  item,
  threadId,
}: {
  item: SecretRequestTurnItem;
  threadId: string;
}) {
  const [busy, setBusy] = React.useState(false);
  const pending = isSecretRequestPending(item);
  const fields = item.fields?.length
    ? item.fields
    : [{ name: "secret", label: item.label }];
  async function submit(form: HTMLFormElement | null, decline: boolean) {
    if (!form || busy || !pending) return;
    const formData = new FormData(form);
    const values: Record<string, string> = {};
    for (const field of fields) {
      const entry = formData.get(field.name);
      values[field.name] = typeof entry === "string" ? entry : "";
    }
    setBusy(true);
    try {
      const ok = await workspaceStore.answerSecretRequest(
        threadId,
        item.id,
        decline
          ? { type: "decline" }
          : item.fields?.length
            ? { type: "save", values }
            : { type: "save", secret: values.secret },
      );
      if (ok) form.reset();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <strong>Secret requested · {item.label}</strong> · {item.secretStatus}
      <p>{item.reason}</p>
      {pending && (
        <form
          className="space-y-2"
          onClick={(e) => e.stopPropagation()}
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void submit(e.currentTarget, false);
          }}
        >
          {item.pageUrl && /^https?:\/\//i.test(item.pageUrl) && (
            <a
              className="block break-all underline"
              href={item.pageUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {item.pageUrl}
            </a>
          )}
          {fields.map((field) => (
            <label key={field.name} className="block">
              {field.label || field.name}
              <input
                {...inputProps}
                name={field.name}
                type="password"
                autoComplete="off"
                disabled={busy}
                required={field.required !== false}
                placeholder={field.placeholder}
              />
            </label>
          ))}
          <button type="submit" disabled={busy} className={action}>
            Save Secret
          </button>
          <button
            disabled={busy}
            type="button"
            className={action}
            onClick={(e) => {
              e.stopPropagation();
              void submit(e.currentTarget.form, true);
            }}
          >
            Decline
          </button>
        </form>
      )}
    </>
  );
}

const ACTIVE_SUBAGENT_STATUSES = new Set([
  "running",
  "starting",
  "working",
  "in_progress",
  "queued",
]);

function SubagentCard({
  item,
  threadId,
  expanded,
  onToggleExpand,
  onOpenThread,
}: {
  item: Extract<TurnItem, { type: "subagent" }>;
  threadId: string;
  expanded: boolean;
  onToggleExpand: () => void;
  onOpenThread?: (id: string, split?: boolean) => void;
}) {
  const [stopping, setStopping] = React.useState(false);
  const child = item.childThreadId;
  const runId = item.runId;
  const subagentId = item.subagentId;
  const canStop =
    ACTIVE_SUBAGENT_STATUSES.has(item.status) &&
    Boolean(threadId && runId && subagentId);

  return (
    <>
      <div className="flex gap-2 items-center w-full">
        <button
          type="button"
          className="flex gap-2 items-center flex-1 min-w-0 text-left cursor-pointer"
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand();
          }}
        >
          {expanded ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}
          <Bot size={14} className="shrink-0" />
          <span className="truncate">{item.title || "Subagent"}</span>
          <span className="bg-[var(--bg-elevated)] px-2 rounded-full shrink-0">
            {item.driver || item.providerInstanceId || "agent"}
          </span>
          <span
            className="ml-auto shrink-0"
            style={{
              color:
                item.status === "completed"
                  ? "var(--green)"
                  : item.status === "failed"
                    ? "var(--red)"
                    : "var(--amber)",
            }}
          >
            ● {item.status}
          </span>
        </button>
        {canStop && runId && subagentId && (
          <button
            type="button"
            title="Stop subagent"
            aria-label="Stop subagent"
            disabled={stopping}
            onClick={(e) => {
              e.stopPropagation();
              setStopping(true);
              void workspaceStore
                .stopSubagent(threadId, runId, subagentId)
                .finally(() => setStopping(false));
            }}
            className="inline-flex items-center gap-1 shrink-0 rounded border border-[var(--red)]/40 bg-[var(--red-soft)] px-2 py-0.5 text-[11px] text-[var(--red)] hover:opacity-90 cursor-pointer disabled:opacity-50"
          >
            <Square size={10} className="fill-current" />
            {stopping ? "Stopping…" : "Stop"}
          </button>
        )}
      </div>
      <p className={expanded ? "whitespace-pre-wrap" : "truncate"}>
        {item.prompt}
      </p>
      {item.progress && <p className="text-[var(--cyan)]">{item.progress}</p>}
      {item.result && (
        <p className={expanded ? "whitespace-pre-wrap" : "line-clamp-2"}>
          {item.result}
        </p>
      )}
      {child && (
        <div className="flex gap-2">
          {["Open Child Thread", "Open in Split"].map((label, i) => (
            <button
              type="button"
              className={action}
              key={label}
              onClick={(e) => {
                e.stopPropagation();
                onOpenThread?.(child, !!i);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

const statusPill =
  "rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]";

function renderDiffSnippet(diffStr: string) {
  const allLines = diffStr.split("\n");
  const lines = allLines.slice(0, 60);
  const remaining = allLines.length - lines.length;
  return (
    <pre className="mt-2 rounded bg-[var(--bg-status)] border border-[var(--border)] p-2.5 text-[11px] leading-relaxed font-mono overflow-x-auto">
      {lines.map((line, i) => {
        const cls =
          line.startsWith("+") && !line.startsWith("+++")
            ? "text-[var(--green)] bg-[var(--green-soft)] block -mx-2.5 px-2.5"
            : line.startsWith("-") && !line.startsWith("---")
              ? "text-[var(--red)] bg-[var(--red-soft)] block -mx-2.5 px-2.5"
              : line.startsWith("@@")
                ? "text-[var(--purple)] block"
                : "text-[var(--text-secondary)] block";
        return (
          <span key={i} className={cls}>
            {line || " "}
          </span>
        );
      })}
      {remaining > 0 && (
        <span className="block pt-1 text-[var(--text-muted)] italic">
          … {remaining} more lines — open Diff tab
        </span>
      )}
    </pre>
  );
}

type RuntimeRequestEntry = NonNullable<
  ReturnType<typeof workspaceStore.getState>["projections"][string]["runtimeRequests"]
>[number];

function WithRuntimeRequest({
  threadId,
  requestId,
  children,
}: {
  threadId: string;
  requestId?: string;
  children: (runtimeReq: RuntimeRequestEntry | undefined) => React.ReactNode;
}) {
  const runtimeReq = React.useSyncExternalStore(workspaceStore.subscribe, () =>
    requestId
      ? workspaceStore
          .getState()
          .projections[threadId]?.runtimeRequests?.find((r) => r.id === requestId)
      : undefined,
  );
  return <>{children(runtimeReq)}</>;
}

function formatDynamicToolTitle(item: TurnItem): string {
  if (item.type === "dynamic_tool" && item.toolName === "schedule_task") {
    const input = item.input;
    const rec =
      input && typeof input === "object" && !Array.isArray(input)
        ? (input as Record<string, unknown>)
        : null;
    const args =
      rec?.args && typeof rec.args === "object" && !Array.isArray(rec.args)
        ? (rec.args as Record<string, unknown>)
        : null;
    const taskId = rec?.scheduledTaskId ?? args?.scheduledTaskId;
    const isUpdate = typeof taskId === "string" && taskId.trim().length > 0;
    if (isUpdate && (!item.title || /create/i.test(item.title) || item.title === "schedule_task")) {
      return "Update scheduled task";
    }
    if (!item.title) {
      return isUpdate ? "Update scheduled task" : "Create scheduled task";
    }
  }
  return (
    item.title ||
    ("toolName" in item && typeof item.toolName === "string"
      ? item.toolName
      : item.type)
  );
}

export const TurnItemCard: React.FC<TurnItemCardProps> = React.memo(function TurnItemCard({
  item,
  checkpoint,
  timestampFormat = "locale",
  nowMs,
  selected,
  expanded,
  compact = false,
  onSelect,
  onToggleExpand,
  onApprove,
  threadId,
  cwd,
  onOpenThread,
  onImplementPlan,
  onRollbackCheckpoint,
}) {
  const [live, setLive] = React.useState<string>();
  const [feedback, setFeedback] = React.useState("");
  const [confirm, setConfirm] = React.useState(false);
  const [implementing, setImplementing] = React.useState(false);
  const hydrateRetryAtRef = React.useRef(0);
  const running =
    item.type === "command_execution" && item.status === "running";
  const omitted =
    item.type === "command_execution"
      ? item.outputOmitted && !item.output
      : item.type === "dynamic_tool"
        ? item.outputOmitted
        : item.type === "subagent"
          ? item.resultOmitted || item.promptOmitted
          : item.type === "reasoning" && item.textOmitted;
  React.useEffect(() => {
    if (!expanded || !omitted) return;
    if (Date.now() < hydrateRetryAtRef.current) return;
    let cancelled = false;
    void Promise.resolve(workspaceStore.hydrateTurnItem(threadId, item.id))
      .then((res) => {
        if (!cancelled && !res) hydrateRetryAtRef.current = Date.now() + 5000;
      })
      .catch(() => {
        if (!cancelled) hydrateRetryAtRef.current = Date.now() + 5000;
      });
    return () => {
      cancelled = true;
    };
  }, [threadId, item.id, expanded, omitted]);
  const initial = React.useRef("");
  initial.current =
    item.type === "command_execution" ? (item.output ?? "") : "";
  React.useEffect(() => {
    if (!expanded || !running) {
      if (!running) setLive(undefined);
      return;
    }
    setLive(undefined);
    const unsub = workspaceStore
      .getBackend()
      ?.subscribeCommandOutput(threadId, item.id, (frame) =>
        setLive((prev) =>
          frame.kind === "replace"
            ? frame.text
            : (prev ?? initial.current) + frame.text,
        ),
      );
    return () => {
      unsub?.();
      setLive(undefined);
    };
  }, [threadId, item.id, expanded, running]);
  React.useEffect(() => {
    if (confirm) {
      const timer = setTimeout(() => setConfirm(false), 5000);
      return () => clearTimeout(timer);
    }
  }, [confirm]);
  const selectionRing = selected
    ? "ring-1 ring-[var(--border-focus)]/75 bg-[var(--accent-soft)]/15"
    : "hover:bg-[var(--bg-hover)]/40";

  if (item.type === "user_message") {
    const timeText = formatMessageTimestamp(
      item.createdAt ?? item.startedAt ?? item.updatedAt,
      nowMs,
      timestampFormat,
    );
    const isAudioOnly =
      !item.text?.trim() &&
      item.attachments?.length === 1 &&
      item.attachments[0]!.mimeType?.startsWith("audio/");
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className="group/user flex flex-col items-end py-1"
      >
        {isAudioOnly ? (
          <AudioNote file={item.attachments![0]!} />
        ) : (
          <div
            className={`vi-user-bubble max-w-[82%] rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border)]/80 px-4 py-2.5 text-[14px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words cursor-pointer transition-colors ${
              selected ? "ring-1 ring-[var(--border-focus)]" : ""
            }`}
          >
            {renderUserMessageText(item.text)}
            {!!item.attachments?.length && (
              <AttachmentGallery
                threadId={threadId}
                attachments={item.attachments}
              />
            )}
          </div>
        )}
        {(timeText || item.text?.trim()) && (
          <div className="mt-1 pr-1 flex items-center gap-2 text-[11.5px] text-[var(--text-muted)] opacity-0 group-hover/user:opacity-100 focus-within:opacity-100 transition-opacity">
            {timeText && <span data-message-time="true">{timeText}</span>}
            {item.text?.trim() && (
              <button
                type="button"
                title="Copy prompt (yy)"
                aria-label="Copy prompt"
                onClick={(e) => {
                  e.stopPropagation();
                  void workspaceStore.copyMessage(item.text);
                }}
                className="p-1 rounded hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
              >
                <Copy size={12.5} />
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  if (item.type === "assistant_message") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`group/reply relative px-1 py-1.5 ${selected ? "before:absolute before:inset-y-1 before:-left-2 before:w-0.5 before:rounded before:bg-[var(--border-focus)]/70" : ""}`}
      >
        <RichMarkdown threadId={threadId} cwd={cwd}>
          {item.text || "…"}
        </RichMarkdown>
        {!!item.attachments?.length && (
          <AttachmentGallery
            threadId={threadId}
            attachments={item.attachments}
          />
        )}
        <div className="mt-1 flex items-center gap-2 text-xs text-[var(--text-muted)]">
          <button type="button" title="Copy message (yy)" aria-label="Copy message"
            onClick={e => { e.stopPropagation(); void workspaceStore.copyMessage(item.text); }}
            className={`inline-flex items-center gap-1.5 px-1.5 py-1 -ml-1.5 rounded-md hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer ${selected ? "" : "opacity-0 group-hover/reply:opacity-100 focus-visible:opacity-100"}`}>
            <Copy size={13} /> Copy
          </button>
          {checkpoint && onRollbackCheckpoint && (
            <button
              type="button"
              title="Revert workspace to this turn's checkpoint"
              aria-label={confirm ? "Confirm revert to checkpoint" : "Revert to checkpoint"}
              onClick={(e) => {
                e.stopPropagation();
                if (!confirm) {
                  setConfirm(true);
                  return;
                }
                setConfirm(false);
                onRollbackCheckpoint(checkpoint.scopeId, checkpoint.checkpointId);
              }}
              className={`inline-flex items-center gap-1.5 px-1.5 py-1 rounded-md cursor-pointer transition-colors ${
                confirm
                  ? "bg-[var(--amber)]/15 text-[var(--amber)] opacity-100"
                  : `hover:bg-[var(--bg-hover)] hover:text-[var(--amber)] ${selected ? "" : "opacity-0 group-hover/reply:opacity-100 focus-visible:opacity-100"}`
              }`}
            >
              <RotateCcw size={13} /> {confirm ? "Confirm revert?" : "Revert"}
            </button>
          )}
          {item.streaming && <span role="status" className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" /> Streaming
          </span>}
        </div>
      </div>
    );
  }

  if (item.type === "reasoning") {
    const preview = (item.text ?? "").replace(/\s+/g, " ").trim().slice(0, 100);
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={
          compact
            ? `group rounded-md px-2 py-1 text-xs transition-colors cursor-pointer ${selectionRing}`
            : `rounded-md border border-[var(--border)]/80 bg-[var(--bg-panel)]/70 px-3 py-2 text-xs transition-colors cursor-pointer ${selectionRing}`
        }
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
            onToggleExpand();
          }}
          className="w-full flex items-center gap-2 text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <Brain className="w-3.5 h-3.5 text-[var(--purple)]/80 shrink-0" />
          <span className="font-mono text-[11px] text-[var(--text-secondary)] shrink-0">
            {item.title || "Reasoning"}
          </span>
          {!expanded && preview && (
            <span className="truncate text-[var(--text-muted)] text-[11px]">
              {preview}
            </span>
          )}
          <span className="ml-auto flex items-center gap-1 text-[var(--text-muted)] shrink-0">
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100" />
            )}
          </span>
        </button>
        {expanded && (
          <div className="mt-1.5 rounded-md border border-[var(--border)] bg-[var(--bg-status)] px-3 py-2 text-[12px] text-[var(--text-secondary)] whitespace-pre-wrap font-mono leading-relaxed">
            {item.text || (item.textOmitted ? "Loading reasoning…" : "(empty)")}
          </div>
        )}
      </div>
    );
  }

  if (item.type === "command_execution") {
    const failed =
      item.outputIndicatesFailure ||
      (typeof item.exitCode === "number" && item.exitCode !== 0);
    const body =
      (running ? live : undefined) ??
      (item.output ||
        (item.outputOmitted ? "Loading output…" : "(no output)"));
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={
          compact
            ? `group rounded-md px-2 py-1 text-xs transition-colors cursor-pointer ${selectionRing}`
            : `rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs transition-colors cursor-pointer ${selectionRing}`
        }
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
            onToggleExpand();
          }}
          className="w-full flex items-center gap-2 text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <Terminal
            className={`w-3.5 h-3.5 shrink-0 ${failed ? "text-[var(--red)]" : "text-[var(--text-muted)]"}`}
          />
          <span className="font-mono text-[12px] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] truncate">
            {item.input}
          </span>
          <span className="ml-auto flex items-center gap-1.5 font-mono text-[10px] shrink-0">
            {item.status === "running" ? (
              <span className="text-[var(--amber)] animate-pulse">running</span>
            ) : failed && typeof item.exitCode === "number" ? (
              <span className="text-[var(--red)]">exit {item.exitCode}</span>
            ) : !compact && typeof item.exitCode === "number" ? (
              <span className="text-[var(--green)]">exit {item.exitCode}</span>
            ) : null}
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] opacity-60 group-hover:opacity-100" />
            )}
          </span>
        </button>
        {expanded && (
          <div className="mt-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-status)] overflow-hidden font-mono text-[11px]">
            <div className="px-3 py-1.5 border-b border-[var(--border)] bg-[var(--bg-elevated)]/50 text-[var(--text-primary)] flex items-center gap-2 overflow-x-auto">
              <span className="text-[var(--text-muted)] select-none">$</span>
              <span className="text-[var(--cyan)] whitespace-pre">{item.input}</span>
            </div>
            <pre className="p-3 text-[11px] text-[var(--text-secondary)] overflow-x-auto max-h-64 whitespace-pre-wrap leading-relaxed">
              {typeof item.exitCode === "number"
                ? `Command exited with code ${item.exitCode}.\n\n${body}`
                : body}
            </pre>
          </div>
        )}
      </div>
    );
  }

  if (item.type === "file_change") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={
          compact
            ? `group rounded-md px-2 py-1 text-xs transition-colors cursor-pointer ${selectionRing}`
            : `rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs transition-colors cursor-pointer ${selectionRing}`
        }
      >
        <div
          className="flex items-center gap-2"
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
            onToggleExpand();
          }}
        >
          <FileCode2 size={14} className="text-[var(--text-muted)] shrink-0" />
          {mediaKind(item.fileName) ? (
            <MediaLink threadId={threadId} href={item.fileName} className="truncate font-mono hover:underline">
              {item.fileName}
            </MediaLink>
          ) : (
            <button
              type="button"
              className="truncate font-mono text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.openFileInInspector(item.fileName);
              }}
            >
              {item.fileName}
            </button>
          )}
          {item.operation && (
            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] font-mono text-[10px] text-[var(--text-muted)]">
              {item.operation}
            </span>
          )}
          <span className="ml-auto flex items-center gap-2 font-mono text-[11px] shrink-0">
            {typeof item.additions === "number" && (
              <span className="text-[var(--green)]">+{item.additions}</span>
            )}
            {typeof item.deletions === "number" && (
              <span className="text-[var(--red)]">-{item.deletions}</span>
            )}
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] opacity-60 group-hover:opacity-100" />
            )}
          </span>
        </div>
        {expanded && item.diffStr && renderDiffSnippet(item.diffStr)}
      </div>
    );
  }

  const itemPending = item.status === "waiting" || item.status === "running";

  if (item.type === "approval_request") {
    return (
      <WithRuntimeRequest threadId={threadId} requestId={item.requestId}>
        {(runtimeReq) => {
          const pending = runtimeReq ? runtimeReq.status === "pending" : itemPending;
          const capability = runtimeReq?.responseCapability;
          const resumable = capability?.type !== "not_resumable";
          const supportsFeedback = capability?.supportsFeedback !== false;
          return (
            <div
              onClick={onSelect}
              data-item-id={item.id}
              className={`rounded-lg border px-3.5 py-3 text-xs transition-colors cursor-pointer ${
                pending
                  ? "border-[var(--amber)]/70 bg-[var(--amber-soft)]"
                  : "border-[var(--border)] bg-[var(--bg-panel)]"
              } ${selectionRing}`}
            >
              <div className="flex items-center gap-2 mb-1.5">
                <ShieldAlert
                  className={`w-4 h-4 shrink-0 ${pending ? "text-[var(--amber)]" : "text-[var(--text-muted)]"}`}
                />
                <span className="font-mono font-semibold text-[var(--text-primary)]">
                  {item.title ||
                    `Approval Required (${item.requestKind ?? "action"})`}
                </span>
                <span className="ml-auto font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-[var(--bg-status)] text-[var(--text-secondary)]">
                  {runtimeReq?.status ?? item.status}
                </span>
              </div>
              {item.prompt && (
                <pre className="my-2 rounded bg-[var(--bg-status)] border border-[var(--border)] p-2 font-mono text-[11px] text-[var(--cyan)] overflow-x-auto whitespace-pre-wrap">
                  {item.prompt}
                </pre>
              )}
              {item.reason && (
                <p className="text-[var(--text-secondary)] mb-2.5">{item.reason}</p>
              )}
              {!resumable && (
                <p className="text-[var(--text-secondary)]">
                  Approval expired / not resumable — send a follow-up message to continue
                </p>
              )}
              {pending && resumable && onApprove && (
                <div className="flex flex-wrap gap-2">
                  {supportsFeedback && (
                    <input
                      {...inputProps}
                      maxLength={500}
                      placeholder="Optional feedback if declining"
                      value={feedback}
                      onChange={(e) => setFeedback(e.target.value)}
                    />
                  )}
                  {(item.options?.length
                    ? item.options
                    : [
                        { decision: "accept", label: "Approve [A]" },
                        { decision: "acceptForSession", label: "Allow Session" },
                        { decision: "decline", label: "Decline [D]" },
                      ]
                  ).map((option, i) => {
                    const decision =
                      option.decision ?? ("id" in option ? option.id : undefined);
                    const valid =
                      decision === "accept" ||
                      decision === "acceptForSession" ||
                      decision === "acceptAlways" ||
                      decision === "cancel" ||
                      decision === "decline";
                    return (
                      <button
                        type="button"
                        key={i}
                        disabled={!valid}
                        className={
                          action +
                          (decision === "decline"
                            ? " text-[var(--red)]"
                            : " text-[var(--green)]")
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          if (valid) {
                            onApprove(
                              item.requestId,
                              decision,
                              decision === "decline" && supportsFeedback
                                ? feedback.trim() || undefined
                                : undefined,
                            );
                            setFeedback("");
                          }
                        }}
                      >
                        {option.label ?? decision}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        }}
      </WithRuntimeRequest>
    );
  }

  if (item.type === "proposed_plan") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-lg border border-[var(--purple)]/40 bg-[var(--bg-panel)] px-3.5 py-3 transition-colors cursor-pointer ${selectionRing}`}
      >
        <div className="flex items-center gap-2 mb-2 text-[11px] font-mono text-[var(--purple)]">
          <Sparkles className="w-3.5 h-3.5" />
          <span className="font-semibold uppercase tracking-wider">
            PROPOSED PLAN
          </span>
        </div>
        <RichMarkdown threadId={threadId} cwd={cwd}>
          {item.markdown}
        </RichMarkdown>
        {onImplementPlan && (
          <button
            type="button"
            className={action + " mt-3 text-[var(--purple)]"}
            disabled={item.streaming || implementing}
            onClick={(e) => {
              e.stopPropagation();
              if (implementing) return;
              setImplementing(true);
              void Promise.resolve(onImplementPlan(item.markdown)).finally(() => {
                setImplementing(false);
              });
            }}
          >
            {implementing ? "Implementing…" : "Implement Plan"}
          </button>
        )}
      </div>
    );
  }

  if (item.type === "todo_list") {
    const steps = Array.isArray(item.steps) ? item.steps : [];
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs transition-colors cursor-pointer ${selectionRing}`}
      >
        <div className="flex items-center gap-2 mb-1.5 font-mono text-[11px] text-[var(--cyan)]">
          <ClipboardList className="w-3.5 h-3.5" />
          <span>Checklist ({steps.length})</span>
        </div>
        <ul className="space-y-1">
          {steps.map((step, i) => (
            <li
              key={step.id ?? i}
              className="flex items-center gap-2 text-[var(--text-secondary)]"
            >
              <CheckCircle2
                className={`w-3.5 h-3.5 shrink-0 ${
                  step.status === "completed" || step.status === "done"
                    ? "text-[var(--green)]"
                    : step.status === "in_progress"
                      ? "text-[var(--amber)]"
                      : "text-[var(--text-muted)]"
                }`}
              />
              <span>{step.title ?? step.text ?? "Step"}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (item.type === "error") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--red)]/50 bg-[var(--red-soft)] px-3 py-2.5 text-xs text-[var(--red)] cursor-pointer ${selectionRing}`}
      >
        <div className="flex items-center gap-2 font-mono font-semibold mb-1">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>Error {item.failure?.code ? `(${item.failure.code})` : ""}</span>
        </div>
        <div className="font-mono text-[11px] whitespace-pre-wrap">
          {item.failure?.message ?? "Unknown error"}
        </div>
      </div>
    );
  }

  if (item.type === "system_notice") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs text-[var(--text-secondary)] flex items-center gap-2 cursor-pointer ${selectionRing}`}
      >
        <Info className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
        <span>{item.message}</span>
      </div>
    );
  }

  if (item.type === "file_search" || item.type === "web_search") {
    const isWeb = item.type === "web_search";
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={
          compact
            ? `group rounded-md px-2 py-1 text-xs transition-colors cursor-pointer ${selectionRing}`
            : `rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs cursor-pointer ${selectionRing}`
        }
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
            onToggleExpand();
          }}
          className="w-full flex items-center gap-2 text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          {isWeb ? (
            <Globe className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
          ) : (
            <FileSearch className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
          )}
          <span className="font-mono text-[12px] truncate">
            {item.type === "web_search"
              ? `Web search: ${item.patterns?.join(", ") ?? ""}`
              : `Search: ${item.pattern ?? ""}`}
          </span>
          <span className="ml-auto text-[var(--text-muted)] shrink-0">
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100" />
            )}
          </span>
        </button>
        {expanded && (
          <pre className="mt-1.5 rounded-md border border-[var(--border)] bg-[var(--bg-status)] p-2.5 text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto max-h-48">
            {JSON.stringify(item.results ?? [], null, 2)}
          </pre>
        )}
      </div>
    );
  }

  const card = (content: React.ReactNode) => (
    <div
      data-item-id={item.id}
      onClick={onSelect}
      className={
        selectionRing +
        " rounded-lg bg-[var(--bg-panel)] border border-[var(--border)] px-3 py-2 text-xs space-y-2"
      }
    >
      {content}
    </div>
  );
  if (item.type === "user_input_request")
    return (
      <WithRuntimeRequest threadId={threadId} requestId={item.requestId}>
        {(runtimeReq) => {
          const status = runtimeReq?.status ?? item.status;
          return card(
            <>
              <span className={statusPill}>{status === "expired" ? "Question expired" : status}</span>
              {(Array.isArray(item.questions) ? item.questions : []).map((q: UserInputQuestion) => {
                const value = item.questionAnswer?.answers?.[q.id];
                const answers = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
                return (
                  <div key={q.id}>
                    <div className="text-[var(--text-secondary)]">{q.question}</div>
                    {answers.map((answer, i) => (
                      <div key={i} className="mt-1 whitespace-pre-wrap">
                        {q.options?.find((o) => o.value === answer)?.label ?? String(answer)}
                      </div>
                    ))}
                    {Array.isArray(value) && !value.length && <div>None selected</div>}
                    {item.questionAnswer?.attachmentsByQuestionId?.[q.id]?.map((a) => (
                      <span key={a.id}>{a.name}</span>
                    ))}
                  </div>
                );
              })}
            </>,
          );
        }}
      </WithRuntimeRequest>
    );
  if (item.type === "checkpoint") {
    const total = (key: "additions" | "deletions") =>
      item.filesTotal?.[key] ??
      item.files?.reduce((sum, f) => sum + (f[key] ?? 0), 0) ??
      0;
    return card(
      <div className="flex items-center gap-2 flex-wrap font-mono">
        Checkpoint · {item.filesTotal?.count ?? item.files?.length ?? 0} files
        <span className="text-[var(--green)]">+{total("additions")}</span>
        <span className="text-[var(--red)]">-{total("deletions")}</span>
        <button
          type="button"
          disabled={!onRollbackCheckpoint}
          className={action + " ml-auto text-[var(--red)]"}
          onClick={(e) => {
            e.stopPropagation();
            if (confirm)
              onRollbackCheckpoint?.(item.scopeId, item.checkpointId);
            setConfirm(!confirm);
          }}
        >
          {confirm ? "Confirm rollback" : "Rollback"}
        </button>
      </div>,
    );
  }
  if (item.type === "subagent") {
    return card(
      <SubagentCard
        item={item}
        threadId={threadId}
        expanded={expanded}
        onToggleExpand={onToggleExpand}
        onOpenThread={onOpenThread}
      />,
    );
  }
  if (item.type === "dynamic_tool") {
    const reference = extractHtmlRenderRef(item);
    const app = extractMcpAppRef(item);
    const images = extractToolOutputImages(item);
    if (reference || app || images.length)
      return (
        <div
          data-item-id={item.id}
          onClick={onSelect}
          className={"w-full " + selectionRing}
        >
          {reference && (
            <React.Suspense fallback={null}>
              <LazyHtmlRenderCard
                key={reference.attachmentId}
                reference={reference}
              />
            </React.Suspense>
          )}
          {app && (
            <React.Suspense fallback={null}>
              <LazyMcpAppCard key={app.attachmentId} app={app} />
            </React.Suspense>
          )}
          {!!images.length && (
            <div className="flex flex-wrap gap-2">
              {images.map(({ index, inlineDataUrl }) => (
                <AssetImage
                  key={index}
                  title={(item.title || "Tool image") + " " + (index + 1)}
                  fallback={inlineDataUrl}
                  resource={{
                    _tag: "tool-output-image",
                    threadId,
                    itemId: item.id,
                    index,
                  }}
                />
              ))}
            </div>
          )}
        </div>
      );
    if (item.viewedImagePath)
      return card(
        <Media
          threadId={threadId}
          src={item.viewedImagePath}
          alt={item.title || item.viewedImagePath}
        />,
      );
  }
  if (item.type === "compaction")
    return card(
      <>
        <strong>Context compacted</strong>{" "}
        {item.beforeTokenCount != null && item.afterTokenCount != null && (
          <span>
            {item.beforeTokenCount} → {item.afterTokenCount} tokens
          </span>
        )}
        <p className="whitespace-pre-wrap">{item.summary}</p>
      </>,
    );
  if (item.type === "secret_request")
    return card(<SecretRequest item={item} threadId={threadId} />);
  if (
    item.type === "run_interrupt_request" ||
    item.type === "run_interrupt_result" ||
    item.type === "notification"
  ) {
    const stopping = item.type === "run_interrupt_request" && itemPending;
    const level = item.type === "notification" ? item.level : undefined;
    const Icon = stopping
      ? LoaderCircle
      : item.type !== "notification"
        ? Square
        : level === "error"
          ? CircleAlert
          : level === "warning"
            ? AlertTriangle
            : Info;
    const tone =
      level === "error"
        ? "text-[var(--red)]"
        : level === "warning"
          ? "text-[var(--amber)]"
          : "text-[var(--text-muted)]";
    return (
      <div
        data-item-id={item.id}
        onClick={onSelect}
        className={`flex items-center gap-2 rounded-md px-2 py-1 text-xs text-[var(--text-secondary)] cursor-pointer ${selectionRing}`}
      >
        <Icon
          size={14}
          aria-label={level}
          className={`shrink-0 ${tone} ${stopping ? "motion-safe:animate-spin" : ""}`}
        />
        <span className="break-words">
          {item.type === "notification"
            ? item.summary || item.message || "Notification"
            : item.type === "run_interrupt_request"
              ? ["Stop requested", item.reason].filter(Boolean).join(" · ")
              : [`Stop ${item.outcome || item.status}`, item.message]
                  .filter(Boolean)
                  .join(" · ")}
        </span>
      </div>
    );
  }
  if (
    item.type === "link_request" ||
    item.type === "handoff_request" ||
    item.type === "feedback_request"
  ) {
    const { requestId } = item;
    const title =
      item.type === "link_request"
        ? "Link request"
        : item.type === "handoff_request"
          ? item.label || "Thread handoff"
          : item.summary || "Feedback requested";
    const detail =
      item.type === "handoff_request" ? item.targetEnvironmentId : item.reason;
    const status =
      item.type === "link_request"
        ? item.linkStatus
        : item.type === "handoff_request"
          ? item.handoffStatus
          : item.feedbackStatus;
    const url = item.type === "link_request" ? item.url : undefined;
    const failure = item.type !== "feedback_request" && item.failure;
    return (
      <WithRuntimeRequest threadId={threadId} requestId={requestId}>
        {(runtimeReq) => {
          const pending = runtimeReq ? runtimeReq.status === "pending" : itemPending;
          const resumable = runtimeReq?.responseCapability?.type !== "not_resumable";
          const needsDecision =
            status === "pending" ||
            runtimeReq?.status === "pending" ||
            (!status && pending);
          return card(
            <>
              <div className="flex items-center gap-2">
                <strong className="text-[var(--text-primary)]">{title}</strong>
                <span className={statusPill}>
                  {status ?? runtimeReq?.status ?? item.status}
                </span>
              </div>
              {detail && <p className="text-[var(--text-secondary)]">{detail}</p>}
              {url && /^https?:\/\//i.test(url) && (
                <button
                  type="button"
                  className="break-all text-left text-[var(--accent)] underline"
                  onClick={(e) => {
                    e.stopPropagation();
                    workspaceStore.openBrowserUrl(url);
                  }}
                >
                  {url}
                </button>
              )}
              {failure && (
                <p className="rounded border border-[var(--red)]/40 px-2 py-1 text-[var(--red)]">
                  {failure}
                </p>
              )}
              {!resumable && (
                <p className="text-[var(--text-secondary)]">
                  Request expired / not resumable — send a follow-up message to continue
                </p>
              )}
              {requestId && needsDecision && resumable && onApprove && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={action + " text-[var(--green)]"}
                    onClick={(e) => {
                      e.stopPropagation();
                      onApprove(requestId, "accept");
                    }}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className={action + " text-[var(--red)]"}
                    onClick={(e) => {
                      e.stopPropagation();
                      onApprove(requestId, "decline");
                    }}
                  >
                    Decline
                  </button>
                </div>
              )}
            </>,
          );
        }}
      </WithRuntimeRequest>
    );
  }
  // Forward-compatible renderer for dynamic_tool, subagent, or any future upstream Orchestration v2 turn item
  return (
    <div
      onClick={onSelect}
      data-item-id={item.id}
      className={
        compact
          ? `group rounded-md px-2 py-1 text-xs transition-colors cursor-pointer ${selectionRing}`
          : `rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs cursor-pointer ${selectionRing}`
      }
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
          onToggleExpand();
        }}
        className="w-full flex items-center gap-2 text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
      >
        <Wrench className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
        <span className="font-mono text-[12px] truncate">
          {formatDynamicToolTitle(item)}
        </span>
        <span className="ml-auto flex items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)] shrink-0">
          {!compact && <span>{item.status}</span>}
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100" />
          )}
        </span>
      </button>
      {expanded && (
        <pre className="mt-1.5 rounded-md border border-[var(--border)] bg-[var(--bg-status)] p-2.5 text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto max-h-56">
          {JSON.stringify(
            item.type === "dynamic_tool"
              ? { input: item.input, output: item.output }
              : item,
            null,
            2,
          )}
        </pre>
      )}
    </div>
  );
});
