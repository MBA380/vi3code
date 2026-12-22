import {AudioNote} from "./AudioNote";
import React from "react";
import { ImageLightbox, Media, RichMarkdown, type LightboxImage } from "./RichMarkdown";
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
import { formatMessageTimestamp } from "./transcriptRows";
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
  FileCode2,
  FileSearch,
  Globe,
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
  readonly selected: boolean;
  readonly expanded: boolean;
  readonly compact?: boolean;
  readonly onSelect: () => void;
  readonly onToggleExpand: () => void;
  readonly threadId: string;
  readonly cwd: string;
  readonly onOpenThread?: (id: string, split?: boolean) => void;
  readonly onRespondInput?: (
    requestId: string,
    answers: Record<string, string | ReadonlyArray<string>>,
  ) => void;
  readonly onImplementPlan?: (markdown: string) => void;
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

const action =
  "rounded border border-[var(--border)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] px-2 py-1 text-xs disabled:opacity-40";
const inputProps = {
  className: action + " w-full",
  onFocus: () => workspaceStore.setVimMode("INSERT"),
  onBlur: () => workspaceStore.setVimMode("NORMAL"),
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
        onResolved?.(resolved);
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
            onResolved?.(next);
          }}
        />
      </button>
      {zoom && (
        <ImageLightbox images={[{ src: url, alt: title }]} close={() => setZoom(false)} />
      )}
    </>
  );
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
  const galleryImages: LightboxImage[] = imageEntries
    .map(({ a, i, title }) => {
      const src =
        resolvedUrls[i] ||
        a.dataUrl ||
        (a.path && /^(https?:|data:)/i.test(a.path) ? a.path : undefined);
      return src ? { src, alt: title } : null;
    })
    .filter((entry): entry is LightboxImage => entry !== null);

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {attachments.map((a, i) => {
        if (a.mimeType?.startsWith("audio/")) return <AudioNote key={a.id ?? i} file={a}/>;
        const title = a.name || a.path || "Attachment";
        if (a.type === "image" || a.mimeType?.startsWith("image/")) {
          const fallback = a.dataUrl || (a.path && /^(https?:|data:)/i.test(a.path) ? a.path : undefined);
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
                onOpen={(src) => {
                  const foundIdx = galleryImages.findIndex((img) => img.src === src);
                  setLightboxIdx(foundIdx >= 0 ? foundIdx : 0);
                }}
              />
            );
          if (a.path)
            return (
              <Media key={i} threadId={threadId} src={a.path} alt={title} />
            );
        }
        return (
          <span
            key={i}
            className="rounded border border-[var(--border)] px-2 py-1 text-xs"
          >
            {title}
          </span>
        );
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
  const pending = item.secretStatus === "pending" || item.status === "waiting";
  const fields = item.fields?.length
    ? item.fields
    : [{ name: "secret", label: item.label }];
  async function submit(form: HTMLFormElement, decline: boolean) {
    if (busy || !pending) return;
    const values = Object.fromEntries(
      Array.from(form.querySelectorAll("input"), (input, i) => {
        const field = fields[i];
        return field ? [field.name, input.value] : null;
      }).filter((entry): entry is [string, string] => entry !== null),
    );
    form.reset();
    setBusy(true);
    try {
      await workspaceStore.answerSecretRequest(
        threadId,
        item.id,
        decline
          ? { type: "decline" }
          : item.fields?.length
            ? { type: "save", values }
            : { type: "save", secret: values.secret },
      );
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
          onSubmit={(e) => {
            e.preventDefault();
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
                type="password"
                autoComplete="off"
                disabled={busy}
                required={field.required !== false}
                placeholder={field.placeholder}
              />
            </label>
          ))}
          <button disabled={busy} className={action}>
            Save Secret
          </button>
          <button
            disabled={busy}
            type="button"
            className={action}
            onClick={(e) => void submit(e.currentTarget.form!, true)}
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

function Questions({
  pending,
  status,
  onDismiss,
  item,
  onRespondInput,
}: {
  pending: boolean;
  status: string;
  onDismiss?: () => void;
  item: Extract<TurnItem, { type: "user_input_request" }>;
  onRespondInput: TurnItemCardProps["onRespondInput"];
}) {
  const questions: typeof item.questions = Array.isArray(item.questions) ? item.questions : [];
  const [choices, setChoices] = React.useState<Record<string, string[]>>({});
  const [other, setOther] = React.useState<Record<string, string>>(() =>
    Object.fromEntries(
      questions.map((q) => [q.id, q.initialAnswer ?? ""]),
    ),
  );
  const answers: Record<string, string | readonly string[]> =
    Object.create(null);
  for (const q of questions) {
    const multi = q.multiSelect || q.isMultiSelect;
    const selected = Object.hasOwn(choices, q.id) ? choices[q.id] : [];
    const selectionsRequired = Boolean(
      multi && q.required === true && q.minSelections !== undefined,
    );
    const raw = other[q.id] ?? "";
    const custom = q.initialAnswer === undefined ? raw.trim() : raw;
    if (q.allowCustomAnswer !== false && custom && !selectionsRequired)
      answers[q.id] = custom;
    else if (q.required === false && !q.options?.length) answers[q.id] = "";
    else if (multi) {
      if (!selected.length) {
        if (!selectionsRequired && !q.required) answers[q.id] = [];
      } else if (selected.length >= (q.minSelections ?? 1))
        answers[q.id] = selected;
    } else if (selected.length || q.required === false)
      answers[q.id] = selected[0] ?? "";
  }
  const complete = questions.every((q) => answers[q.id] != null);
  const group = React.useId();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (pending && complete) onRespondInput?.(item.requestId, answers);
      }}
    >
      {questions.map((q) => {
        const multi = q.multiSelect || q.isMultiSelect;
        const selected = Object.hasOwn(choices, q.id) ? choices[q.id] : [];
        return (
          <fieldset className="space-y-1.5" key={q.id} disabled={!pending}>
            <legend className="font-semibold mb-2">
              {q.header && (
                <span className="text-[var(--cyan)] mr-2">{q.header}</span>
              )}
              {q.question}
            </legend>
            {q.options?.map((o) => {
              const value = o.value !== undefined ? o.value : o.label;
              return (
                <label
                  key={value}
                  className={
                    action +
                    " flex items-center gap-2 has-checked:border-[var(--accent)] cursor-pointer"
                  }
                >
                  <input
                    type={multi ? "checkbox" : "radio"}
                    name={group + q.id}
                    checked={selected.includes(value)}
                    onChange={(e) => {
                      setChoices({
                        ...choices,
                        [q.id]: !multi
                          ? [value]
                          : e.target.checked
                            ? [...selected, value]
                            : selected.filter((x) => x !== value),
                      });
                      setOther({ ...other, [q.id]: "" });
                    }}
                  />
                  <span>
                    {o.label}
                    {o.description && (
                      <span className="block text-[var(--text-muted)]">
                        {o.description}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
            {q.allowCustomAnswer !== false && (
              <input
                {...inputProps}
                placeholder="Other"
                aria-label={"Other answer for " + q.question}
                value={other[q.id] ?? ""}
                onChange={(e) => {
                  setOther({ ...other, [q.id]: e.target.value });
                  if (e.target.value.trim() || q.initialAnswer !== undefined)
                    setChoices({ ...choices, [q.id]: [] });
                }}
              />
            )}
          </fieldset>
        );
      })}
      {pending ? (
        <div className="flex gap-2">
          <button
            className={action + " text-[var(--accent)]"}
            disabled={!onRespondInput || !complete}
          >
            Submit Answer
          </button>
          {onDismiss && (
            <button type="button" className={action} onClick={onDismiss}>
              Dismiss
            </button>
          )}
        </div>
      ) : (
        <span className={statusPill}>{status}</span>
      )}
    </form>
  );
}

function renderDiffSnippet(diffStr: string) {
  const lines = diffStr.split("\n").slice(0, 60);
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

export const TurnItemCard: React.FC<TurnItemCardProps> = React.memo(function TurnItemCard({
  item,
  checkpoint,
  timestampFormat = "locale",
  selected,
  expanded,
  compact = false,
  onSelect,
  onToggleExpand,
  onApprove,
  threadId,
  cwd,
  onOpenThread,
  onRespondInput,
  onImplementPlan,
  onRollbackCheckpoint,
}) {
  const [live, setLive] = React.useState<string>();
  const [feedback, setFeedback] = React.useState("");
  const [confirm, setConfirm] = React.useState(false);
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
    if (expanded && omitted)
      void workspaceStore.hydrateTurnItem(threadId, item.id);
  }, [threadId, item.id, expanded, omitted]);
  const initial = React.useRef("");
  initial.current =
    item.type === "command_execution" ? (item.output ?? "") : "";
  React.useEffect(() => {
    if (!expanded || !running) return;
    setLive(undefined);
    return workspaceStore
      .getBackend()
      ?.subscribeCommandOutput(threadId, item.id, (frame) =>
        setLive((prev) =>
          frame.kind === "replace"
            ? frame.text
            : (prev ?? initial.current) + frame.text,
        ),
      );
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
      Date.now(),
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
            className={`max-w-[82%] rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border)]/70 px-4 py-2.5 text-[14px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words cursor-pointer transition-colors ${
              selected ? "ring-1 ring-[var(--border-focus)]" : ""
            }`}
          >
            {item.text}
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
                        key={i}
                        disabled={!valid}
                        className={
                          action +
                          (decision === "decline"
                            ? " text-[var(--red)]"
                            : " text-[var(--green)]")
                        }
                        onClick={() => {
                          if (valid)
                            onApprove(
                              item.requestId,
                              decision,
                              decision === "decline" && supportsFeedback
                                ? feedback.trim() || undefined
                                : undefined,
                            );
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
            className={action + " mt-3 text-[var(--purple)]"}
            disabled={item.streaming}
            onClick={() => onImplementPlan(item.markdown)}
          >
            Implement Plan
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
          const pending = runtimeReq ? runtimeReq.status === "pending" : itemPending;
          const capability = runtimeReq?.responseCapability;
          return card(
            <Questions
              item={item}
              pending={pending}
              status={runtimeReq?.status ?? item.status}
              onRespondInput={onRespondInput}
              onDismiss={
                item.responseMode === "message" || capability?.type === "message"
                  ? () => void workspaceStore.dismissUserInput(threadId, item.requestId)
                  : undefined
              }
            />,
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
          disabled={!onRollbackCheckpoint}
          className={action + " ml-auto text-[var(--red)]"}
          onClick={() => {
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
                  onClick={() => workspaceStore.openBrowserUrl(url)}
                >
                  {url}
                </button>
              )}
              {failure && (
                <p className="rounded border border-[var(--red)]/40 px-2 py-1 text-[var(--red)]">
                  {failure}
                </p>
              )}
              {requestId && needsDecision && onApprove && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={action + " text-[var(--green)]"}
                    onClick={() => onApprove(requestId, "accept")}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className={action + " text-[var(--red)]"}
                    onClick={() => onApprove(requestId, "decline")}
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
          {item.title ||
            ("toolName" in item && typeof item.toolName === "string"
              ? item.toolName
              : item.type)}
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
