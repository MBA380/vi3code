import React from "react";
import { Media, RichMarkdown, Viewer } from "./RichMarkdown";
import {
  HtmlRenderCard,
  extractHtmlRenderRef,
  extractMcpAppRef,
  McpAppCard,
  extractToolOutputImages,
} from "./HtmlRenderCard";
import { workspaceStore } from "../state/store";
import {
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  FileCode2,
  FileSearch,
  Globe,
  Info,
  ShieldAlert,
  Sparkles,
  Terminal,
  User,
  Wrench,
} from "lucide-react";
import type {
  ApprovalDecision,
  TurnItem,
  TurnItemAttachment,
  AssetResourceRequest,
  SecretRequestTurnItem,
} from "../protocol/types";

interface TurnItemCardProps {
  readonly item: TurnItem;
  readonly selected: boolean;
  readonly expanded: boolean;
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

function AssetImage({
  resource,
  title,
  fallback,
}: {
  resource: AssetResourceRequest;
  title: string;
  fallback?: string;
}) {
  const [url, setUrl] = React.useState<string | null>();
  const [zoom, setZoom] = React.useState(false);
  const key = JSON.stringify(resource);
  React.useEffect(() => {
    let active = true;
    setUrl(undefined);
    const request = workspaceStore.getBackend()?.createAssetUrl(resource);
    void Promise.resolve(request)
      .catch(() => null)
      .then((src) => {
        if (active) setUrl(src || fallback || null);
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
        onClick={() => setZoom(true)}
      >
        <img
          src={url}
          alt={title}
          className="max-h-56 max-w-full rounded object-contain"
          onError={() => setUrl((url !== fallback && fallback) || null)}
        />
      </button>
      {zoom && (
        <Viewer title={title} close={() => setZoom(false)}>
          <img src={url} alt={title} className="max-w-none" />
        </Viewer>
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
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {attachments.map((a, i) => {
        const title = a.name || a.path || "Attachment";
        if (a.type === "image" || a.mimeType?.startsWith("image/")) {
          if (a.id)
            return (
              <AssetImage
                key={a.id}
                title={title}
                resource={{
                  _tag: "attachment",
                  attachmentId: a.id,
                  fileName: a.name,
                  mimeType: a.mimeType,
                  disposition: "inline",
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
      Array.from(form.querySelectorAll("input"), (input, i) => [
        fields[i].name,
        input.value,
      ]),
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

function Questions({
  item,
  onRespondInput,
}: {
  item: Extract<TurnItem, { type: "user_input_request" }>;
  onRespondInput: TurnItemCardProps["onRespondInput"];
}) {
  const [choices, setChoices] = React.useState<Record<string, string[]>>({});
  const [other, setOther] = React.useState<Record<string, string>>(() =>
    Object.fromEntries(
      item.questions.map((q) => [q.id, q.initialAnswer ?? ""]),
    ),
  );
  const pending = item.status === "waiting" || item.status === "running";
  const answers: Record<string, string | readonly string[]> =
    Object.create(null);
  for (const q of item.questions) {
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
  const complete = item.questions.every((q) => answers[q.id] != null);
  const group = React.useId();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (pending && complete) onRespondInput?.(item.requestId, answers);
      }}
    >
      {item.questions.map((q) => {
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
        <button
          className={action + " text-[var(--accent)]"}
          disabled={!onRespondInput || !complete}
        >
          Submit Answer
        </button>
      ) : (
        item.status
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

export const TurnItemCard: React.FC<TurnItemCardProps> = ({
  item,
  selected,
  expanded,
  onSelect,
  onToggleExpand,
  onApprove,
  threadId,
  cwd,
  onOpenThread,
  onRespondInput,
  onImplementPlan,
  onRollbackCheckpoint,
}) => {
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
    ? "ring-1 ring-[var(--border-focus)] bg-[var(--accent-soft)]/30"
    : "hover:bg-[var(--bg-hover)]/40";

  if (item.type === "user_message") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`group rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 py-2.5 transition-colors cursor-pointer ${selectionRing}`}
      >
        <div className="flex items-center gap-2 mb-1.5 text-[11px] font-mono text-[var(--text-muted)]">
          <User className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span className="text-[var(--accent)] font-semibold uppercase tracking-wider">
            YOU
          </span>
          {selected && (
            <span className="ml-auto text-[10px] text-[var(--accent)]">
              yy yank
            </span>
          )}
        </div>
        <div className="text-sm text-[var(--text-primary)] whitespace-pre-wrap leading-relaxed">
          {item.text}
          {!!item.attachments?.length && (
            <AttachmentGallery
              threadId={threadId}
              attachments={item.attachments}
            />
          )}
        </div>
      </div>
    );
  }

  if (item.type === "assistant_message") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`group rounded-lg border border-transparent px-3.5 py-2.5 transition-colors cursor-pointer ${selectionRing}`}
      >
        <div className="flex items-center gap-2 mb-1.5 text-[11px] font-mono text-[var(--text-muted)]">
          <Bot className="w-3.5 h-3.5 text-[var(--green)]" />
          <span className="text-[var(--green)] font-semibold uppercase tracking-wider">
            AGENT
          </span>
          {item.streaming && (
            <span className="inline-flex items-center gap-1 text-[10px] text-[var(--amber)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--amber)] animate-pulse" />
              streaming
            </span>
          )}
          {selected && (
            <span className="ml-auto text-[10px] text-[var(--accent)]">
              yy yank
            </span>
          )}
        </div>
        <RichMarkdown threadId={threadId} cwd={cwd}>
          {item.text || "…"}
        </RichMarkdown>
        {!!item.attachments?.length && (
          <AttachmentGallery
            threadId={threadId}
            attachments={item.attachments}
          />
        )}
      </div>
    );
  }

  if (item.type === "reasoning") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--border)]/80 bg-[var(--bg-panel)]/70 px-3 py-2 text-xs transition-colors cursor-pointer ${selectionRing}`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand();
          }}
          className="w-full flex items-center gap-2 text-left text-[var(--text-secondary)]"
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          )}
          <Brain className="w-3.5 h-3.5 text-[var(--purple)] shrink-0" />
          <span className="font-mono text-[11px] text-[var(--purple)]">
            {item.title || "Reasoning"}
          </span>
          {!expanded && (
            <span className="truncate text-[var(--text-muted)] ml-1">
              {item.text.slice(0, 90)}
            </span>
          )}
          <span className="ml-auto font-mono text-[10px] text-[var(--text-muted)]">
            {expanded ? "zc fold" : "zo unfold"}
          </span>
        </button>
        {expanded && (
          <div className="mt-2 pl-5 text-[12px] text-[var(--text-secondary)] whitespace-pre-wrap font-mono leading-relaxed border-l border-[var(--border)]">
            {item.text}
          </div>
        )}
      </div>
    );
  }

  if (item.type === "command_execution") {
    const failed =
      item.outputIndicatesFailure ||
      (typeof item.exitCode === "number" && item.exitCode !== 0);
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs transition-colors cursor-pointer ${selectionRing}`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand();
          }}
          className="w-full flex items-center gap-2 text-left"
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
          )}
          <Terminal
            className={`w-3.5 h-3.5 shrink-0 ${failed ? "text-[var(--red)]" : "text-[var(--cyan)]"}`}
          />
          <span className="font-mono text-[12px] text-[var(--text-primary)] truncate">
            {item.input}
          </span>
          <span className="ml-auto flex items-center gap-1.5 font-mono text-[10px] shrink-0">
            {item.status === "running" ? (
              <span className="text-[var(--amber)] animate-pulse">running</span>
            ) : typeof item.exitCode === "number" ? (
              <span
                className={failed ? "text-[var(--red)]" : "text-[var(--green)]"}
              >
                exit {item.exitCode}
              </span>
            ) : null}
          </span>
        </button>
        {expanded && (
          <pre className="mt-2 rounded bg-[var(--bg-status)] border border-[var(--border)] p-2.5 text-[11px] text-[var(--text-secondary)] font-mono overflow-x-auto max-h-64 whitespace-pre-wrap">
            {(running ? live : undefined) ??
              (item.output ||
                (item.outputOmitted ? "Loading output…" : "(no output)"))}
          </pre>
        )}
      </div>
    );
  }

  if (item.type === "file_change") {
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs transition-colors cursor-pointer ${selectionRing}`}
      >
        <div className="flex items-center gap-2">
          <button title="Toggle diff" onClick={onToggleExpand}>
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          <FileCode2 size={14} />
          <button
            className="truncate font-mono hover:underline"
            onClick={() => workspaceStore.openFileInInspector(item.fileName)}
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
          </span>
        </div>
        {expanded && item.diffStr && renderDiffSnippet(item.diffStr)}
      </div>
    );
  }

  if (item.type === "approval_request") {
    const pending = item.status === "waiting" || item.status === "running";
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
            {item.status}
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
        {pending && onApprove && (
          <div className="flex flex-wrap gap-2">
            <input
              {...inputProps}
              maxLength={500}
              placeholder="Optional feedback if declining"
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
            />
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
                        decision === "decline"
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
    return (
      <div
        onClick={onSelect}
        data-item-id={item.id}
        className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs transition-colors cursor-pointer ${selectionRing}`}
      >
        <div className="flex items-center gap-2 mb-1.5 font-mono text-[11px] text-[var(--cyan)]">
          <ClipboardList className="w-3.5 h-3.5" />
          <span>Checklist ({item.steps.length})</span>
        </div>
        <ul className="space-y-1">
          {item.steps.map((step, i) => (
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
          <span>Error {item.failure.code ? `(${item.failure.code})` : ""}</span>
        </div>
        <div className="font-mono text-[11px] whitespace-pre-wrap">
          {item.failure.message}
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
        className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs cursor-pointer ${selectionRing}`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand();
          }}
          className="w-full flex items-center gap-2 text-left"
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          )}
          {isWeb ? (
            <Globe className="w-3.5 h-3.5 text-[var(--cyan)]" />
          ) : (
            <FileSearch className="w-3.5 h-3.5 text-[var(--cyan)]" />
          )}
          <span className="font-mono text-[var(--text-primary)] truncate">
            {item.type === "web_search"
              ? `Web search: ${item.patterns?.join(", ") ?? ""}`
              : `Search: ${item.pattern ?? ""}`}
          </span>
        </button>
        {expanded && (
          <pre className="mt-2 rounded bg-[var(--bg-status)] p-2 text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto max-h-48">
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
    return card(<Questions item={item} onRespondInput={onRespondInput} />);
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
    const child = item.childThreadId;
    return card(
      <>
        <button
          className="flex gap-2 items-center w-full"
          onClick={onToggleExpand}
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <Bot size={14} />
          {item.title || "Subagent"}
          <span className="bg-[var(--bg-elevated)] px-2 rounded-full">
            {item.driver || item.providerInstanceId || "agent"}
          </span>
          <span
            className="ml-auto"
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
      </>,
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
            <HtmlRenderCard
              key={reference.attachmentId}
              reference={reference}
            />
          )}
          {app && <McpAppCard key={app.attachmentId} app={app} />}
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
  if (item.type === "link_request")
    return card(
      <>
        <strong>Link request · {item.linkStatus}</strong>
        <p>{item.reason}</p>
        {item.url && /^https?:\/\//i.test(item.url) && (
          <button
            className={action}
            onClick={() => workspaceStore.openBrowserUrl(item.url)}
          >
            {item.url}
          </button>
        )}
      </>,
    );
  if (item.type === "handoff_request")
    return card(
      <>
        <strong>{item.label || "Thread handoff"}</strong> · {item.handoffStatus}
      </>,
    );
  // Forward-compatible renderer for dynamic_tool, subagent, or any future upstream Orchestration v2 turn item
  return (
    <div
      onClick={onSelect}
      data-item-id={item.id}
      className={`rounded-md border border-[var(--border)] bg-[var(--bg-panel)] px-3 py-2 text-xs cursor-pointer ${selectionRing}`}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleExpand();
        }}
        className="w-full flex items-center gap-2 text-left"
      >
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        )}
        <Wrench className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        <span className="font-mono text-[var(--text-secondary)] truncate">
          {item.title ||
            ("toolName" in item && typeof item.toolName === "string"
              ? item.toolName
              : item.type)}
        </span>
        <span className="ml-auto font-mono text-[10px] text-[var(--text-muted)]">
          {item.status}
        </span>
      </button>
      {expanded && (
        <pre className="mt-2 rounded bg-[var(--bg-status)] p-2 text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto max-h-56">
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
};
