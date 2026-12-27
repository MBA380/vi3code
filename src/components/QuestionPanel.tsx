import { Check, ChevronDown, ChevronUp, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { workspaceStore, type PendingUserInputView } from "../state/store";
import type { questionFlow } from "../state/composerDrafts";
import type { ComposerEditorElement } from "./InlineComposerEditor";
import { RichMarkdown } from "./RichMarkdown";

export function QuestionPanel({
  flow,
  prompt,
  threadId,
  cwd,
  active,
  disabled,
  editor,
  advance,
  dismiss,
}: {
  flow: NonNullable<ReturnType<typeof questionFlow>>;
  prompt: PendingUserInputView;
  threadId: string;
  cwd: string;
  active: boolean;
  disabled: boolean;
  editor: RefObject<ComposerEditorElement | null>;
  advance: () => void;
  dismiss: () => void;
}) {
  const { question: q, index, selected } = flow;
  const [collapsed, setCollapsed] = useState(false);
  const [typing, setTyping] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const title = useId();
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef({ advance, selected, questionId: q.id });
  const selectRef = useRef<(value: string) => void>(() => {});
  useLayoutEffect(() => {
    latest.current = { advance, selected, questionId: q.id };
  });
  useLayoutEffect(() => {
    const sync = () => setTyping(document.activeElement === editor.current);
    sync();
    document.addEventListener("focusin", sync);
    document.addEventListener("focusout", sync);
    return () => {
      document.removeEventListener("focusin", sync);
      document.removeEventListener("focusout", sync);
    };
  }, [editor]);
  useLayoutEffect(
    () => () => window.clearTimeout(timer.current),
    [disabled, collapsed, active, q.id, prompt.requestId, threadId],
  );
  const select = (value: string) => {
    const previous = flow.getDraft();
    if (disabled || !flow.select(value)) return;
    if (previous.draft || previous.attachments.length)
      workspaceStore.pushToast("Your draft will be back after this question", "info");
    if (q.multiSelect) return;
    const originQuestionId = q.id;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (
        !workspaceStore.getState().activeModal &&
        latest.current.questionId === originQuestionId &&
        latest.current.selected.includes(value)
      )
        latest.current.advance();
    }, 200);
  };
  useLayoutEffect(() => {
    selectRef.current = select;
  });
  useLayoutEffect(() => {
    if (!active || disabled || collapsed || !q.options.length) return;
    const handle = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.shiftKey ||
        e.metaKey ||
        workspaceStore.getState().activeModal
      )
        return;
      const target = e.target;
      if (
        !(target instanceof HTMLElement) ||
        target.closest('dialog,[role="dialog"],[role="menu"],[role="combobox"],[aria-modal="true"]')
      )
        return;
      const inEditor = target === editor.current;
      const mac = /Mac/.test(navigator.platform);
      if (inEditor) {
        if (!((e.altKey && !e.ctrlKey) || (mac && e.ctrlKey && !e.altKey))) return;
        if (mac && e.altKey && /^[!-/:-~]$/.test(e.key)) return;
      } else if (e.ctrlKey || e.altKey || target.isContentEditable || target.matches("input,select,textarea"))
        return;
      const n = inEditor ? Number(/^Digit([1-9])$/.exec(e.code)?.[1]) : Number(e.key);
      const option = q.options[n - 1];
      if (!option || n > 9) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) selectRef.current(option.value ?? option.label);
    };
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [active, disabled, collapsed, q.options, editor]);
  return (
    <section
      className="vi-question"
      aria-label="Pending question"
      ref={ref}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === " " || e.key === "Enter") {
          e.stopPropagation();
          if (e.repeat) e.preventDefault();
        }
        if (!["ArrowUp", "ArrowDown", "j", "k"].includes(e.key) || collapsed) return;
        e.preventDefault();
        e.stopPropagation();
        const buttons = Array.from(ref.current!.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"));
        if (buttons.length === 0) return;
        const pos = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const down = e.key === "j" || e.key === "ArrowDown";
        buttons[
          pos < 0
            ? down
              ? 0
              : buttons.length - 1
            : (pos + (down ? 1 : -1) + buttons.length) % buttons.length
        ]?.focus();
      }}
    >
      <header>
        <button type="button" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
          <span className="truncate">
            {q.header || "Question"}
            {collapsed && " · " + q.question}
          </span>
          {prompt.questions.length > 1 && (
            <span className="ml-auto">
              {index + 1}/{prompt.questions.length}
            </span>
          )}
          {collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
        {prompt.dismissible && (
          <button
            type="button"
            aria-label="Dismiss question without answering"
            title="Dismiss question without answering"
            disabled={disabled}
            onClick={dismiss}
          >
            <X size={15} />
          </button>
        )}
      </header>
      {!collapsed && (
        <div className="vi-question-body">
          <div id={title} dir="auto">
            <RichMarkdown cwd={cwd} threadId={threadId}>
              {q.question}
            </RichMarkdown>
          </div>
          {q.multiSelect && (
            <small>
              {q.minSelections ? "Select at least " + q.minSelections : "Select all that apply"}
              {!q.required && " · Optional"}
            </small>
          )}
          <div role="group" aria-labelledby={title}>
            {q.options.map((o, i) => {
              const value = o.value ?? o.label;
              const checked = selected.includes(value);
              return (
                <div key={i}>
                  <button
                    type="button"
                    className="vi-answer"
                    aria-pressed={checked}
                    disabled={disabled}
                    onClick={() => select(value)}
                  >
                    <span className={q.multiSelect ? "rounded" : "rounded-full"}>
                      {checked && (q.multiSelect ? <Check size={13} /> : <i />)}
                    </span>
                    <span className="min-w-0 flex-1" dir="auto">
                      {o.label}
                      {o.description && o.description !== o.label && <small>{o.description}</small>}
                    </span>
                    {i < 9 && (
                      <kbd>
                        {typing ? (/Mac/.test(navigator.platform) ? "⌥" : "Alt+") : ""}
                        {i + 1}
                      </kbd>
                    )}
                  </button>
                  {o.preview && (
                    <div className="pl-7 pb-2">
                      <RichMarkdown cwd={cwd} threadId={threadId}>
                        {o.preview}
                      </RichMarkdown>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {prompt.responseCapability === "not_resumable" && (
            <p role="status">This question can no longer be answered.</p>
          )}
        </div>
      )}
    </section>
  );
}
