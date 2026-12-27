import React, { forwardRef, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import {
  extractRemainingImageContextIds,
  parseInlineImageRefs,
  splitTextWithInlineImageRefs,
} from "../state/composerInlineImages";

export interface ComposerEditorElement extends HTMLDivElement {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly disabled: boolean;
  setSelectionRange(start: number, end: number): void;
}

export interface InlineComposerEditorProps {
  readonly value: string;
  readonly onChange: (nextValue: string) => void;
  readonly onInlineImageRemoved?: (contextId: string, nextValue: string) => void;
  readonly onPasteFiles?: (files: File[], start: number, end: number) => void;
  readonly onSelectionChange?: (el: ComposerEditorElement) => void;
  readonly onFocus?: (e: React.FocusEvent<HTMLDivElement>) => void;
  readonly onBlur?: (e: React.FocusEvent<HTMLDivElement>) => void;
  readonly onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  readonly readOnly?: boolean;
  readonly disabled?: boolean;
  readonly placeholder?: string;
  readonly className?: string;
  readonly "aria-label"?: string;
  readonly "aria-expanded"?: boolean;
  readonly "aria-controls"?: string;
  readonly "aria-activedescendant"?: string;
}

const IMAGE_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="shrink-0 opacity-80"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>';

const PILL_CLASS =
  "inline-flex items-center gap-1 align-baseline mx-0.5 px-1 py-0.25 rounded bg-[var(--bg-elevated)]/90 border border-[var(--border)]/70 text-[13.5px] font-medium text-[var(--text-primary)] select-none";

const TRAILING_BR_ATTR = "data-inline-trailing-br";
const INLINE_REF_ATTR = "data-inline-image-ref";
const INLINE_ID_ATTR = "data-inline-image-id";

function normalizeTextNodeValue(raw: string | null): string {
  return (raw ?? "").replace(/\u00a0/g, " ");
}

function isBlockTag(tagName: string): boolean {
  return tagName === "DIV" || tagName === "P";
}

function serializeNode(node: Node, out: { value: string }): void {
  if (node.nodeType === Node.TEXT_NODE) {
    out.value += normalizeTextNodeValue(node.nodeValue);
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as HTMLElement;
  const refToken = el.getAttribute(INLINE_REF_ATTR);
  if (refToken !== null) {
    out.value += refToken;
    return;
  }
  if (el.tagName === "BR") {
    if (!el.hasAttribute(TRAILING_BR_ATTR)) {
      out.value += "\n";
    }
    return;
  }
  const block = isBlockTag(el.tagName);
  if (block && out.value.length > 0 && !out.value.endsWith("\n")) {
    out.value += "\n";
  }
  for (let i = 0; i < el.childNodes.length; i += 1) {
    serializeNode(el.childNodes[i]!, out);
  }
}

export function serializeEditorDom(root: HTMLElement): string {
  const out = { value: "" };
  for (let i = 0; i < root.childNodes.length; i += 1) {
    serializeNode(root.childNodes[i]!, out);
  }
  return out.value;
}

function measureNodeLength(node: Node, precedingValue: string): number {
  const out = { value: precedingValue };
  serializeNode(node, out);
  return out.value.length - precedingValue.length;
}

function getSerializedOffset(root: HTMLElement, targetNode: Node, targetOffset: number): number {
  const out = { value: "" };
  let resolved: number | null = null;

  const walk = (node: Node): boolean => {
    if (resolved !== null) return true;

    if (node === targetNode) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = normalizeTextNodeValue(node.nodeValue);
        resolved = out.value.length + Math.max(0, Math.min(targetOffset, text.length));
        return true;
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        const refToken = el.getAttribute(INLINE_REF_ATTR);
        if (refToken !== null) {
          resolved = out.value.length + (targetOffset > 0 ? refToken.length : 0);
          return true;
        }
        const limit = Math.max(0, Math.min(targetOffset, el.childNodes.length));
        for (let i = 0; i < limit; i += 1) {
          serializeNode(el.childNodes[i]!, out);
        }
        resolved = out.value.length;
        return true;
      }
    }

    if (node.nodeType === Node.TEXT_NODE) {
      out.value += normalizeTextNodeValue(node.nodeValue);
      return false;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return false;
    const el = node as HTMLElement;
    const refToken = el.getAttribute(INLINE_REF_ATTR);
    if (refToken !== null) {
      if (el.contains(targetNode)) {
        // Snap inside an atomic pill to its end boundary unless at offset 0 of its start.
        resolved = out.value.length + refToken.length;
        return true;
      }
      out.value += refToken;
      return false;
    }
    if (el.tagName === "BR") {
      if (!el.hasAttribute(TRAILING_BR_ATTR)) {
        out.value += "\n";
      }
      return false;
    }
    if (isBlockTag(el.tagName) && out.value.length > 0 && !out.value.endsWith("\n")) {
      out.value += "\n";
    }
    for (let i = 0; i < el.childNodes.length; i += 1) {
      if (walk(el.childNodes[i]!)) return true;
    }
    return false;
  };

  if (targetNode === root) {
    const limit = Math.max(0, Math.min(targetOffset, root.childNodes.length));
    for (let i = 0; i < limit; i += 1) {
      serializeNode(root.childNodes[i]!, out);
    }
    return out.value.length;
  }

  for (let i = 0; i < root.childNodes.length; i += 1) {
    if (walk(root.childNodes[i]!)) return resolved ?? out.value.length;
  }
  return out.value.length;
}

function getSelectionOffsets(root: HTMLElement): { start: number; end: number } {
  const sel = typeof window !== "undefined" ? window.getSelection() : null;
  if (!sel || sel.rangeCount === 0) {
    const len = serializeEditorDom(root).length;
    return { start: len, end: len };
  }
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    const len = serializeEditorDom(root).length;
    return { start: len, end: len };
  }
  const a = getSerializedOffset(root, range.startContainer, range.startOffset);
  const b = getSerializedOffset(root, range.endContainer, range.endOffset);
  return a <= b ? { start: a, end: b } : { start: b, end: a };
}

function resolveDomPoint(root: HTMLElement, targetOffset: number): { node: Node; offset: number } {
  const clamped = Math.max(0, targetOffset);
  let pos = 0;
  let runningValue = "";

  for (let i = 0; i < root.childNodes.length; i += 1) {
    const child = root.childNodes[i]!;
    if (child.nodeType === Node.TEXT_NODE) {
      const len = normalizeTextNodeValue(child.nodeValue).length;
      if (clamped <= pos + len) {
        return { node: child, offset: Math.max(0, clamped - pos) };
      }
      pos += len;
      runningValue += normalizeTextNodeValue(child.nodeValue);
      continue;
    }
    if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as HTMLElement;
      if (el.hasAttribute(TRAILING_BR_ATTR)) {
        return { node: root, offset: i };
      }
      const refToken = el.getAttribute(INLINE_REF_ATTR);
      if (refToken !== null) {
        if (clamped <= pos) {
          return { node: root, offset: i };
        }
        if (clamped < pos + refToken.length) {
          return { node: root, offset: i + 1 };
        }
        pos += refToken.length;
        runningValue += refToken;
        continue;
      }
      const len = measureNodeLength(child, runningValue);
      if (clamped <= pos) {
        return { node: root, offset: i };
      }
      if (clamped <= pos + len) {
        return { node: root, offset: i + 1 };
      }
      pos += len;
      const out = { value: runningValue };
      serializeNode(child, out);
      runningValue = out.value;
    }
  }

  const last = root.lastChild;
  if (last && last.nodeType === Node.ELEMENT_NODE && (last as HTMLElement).hasAttribute(TRAILING_BR_ATTR)) {
    return { node: root, offset: root.childNodes.length - 1 };
  }
  if (last && last.nodeType === Node.TEXT_NODE) {
    return { node: last, offset: (last.nodeValue ?? "").length };
  }
  return { node: root, offset: root.childNodes.length };
}

function setDomSelectionRange(root: HTMLElement, start: number, end: number): void {
  const sel = typeof window !== "undefined" ? window.getSelection() : null;
  if (!sel) return;
  const s = Math.min(start, end);
  const e = Math.max(start, end);
  const startPt = resolveDomPoint(root, s);
  const endPt = s === e ? startPt : resolveDomPoint(root, e);
  try {
    const range = document.createRange();
    range.setStart(startPt.node, startPt.offset);
    range.setEnd(endPt.node, endPt.offset);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // ignore invalid range in detached/unfocused nodes
  }
}

function createInlineImagePill(label: string, contextId: string, raw: string): HTMLSpanElement {
  const pill = document.createElement("span");
  pill.setAttribute("contenteditable", "false");
  pill.setAttribute(INLINE_REF_ATTR, raw);
  pill.setAttribute(INLINE_ID_ATTR, contextId);
  pill.setAttribute("title", label);
  pill.className = PILL_CLASS;

  const iconWrap = document.createElement("span");
  iconWrap.className = "inline-flex items-center shrink-0 text-[var(--text-secondary)]";
  iconWrap.innerHTML = IMAGE_ICON_SVG;

  const text = document.createElement("span");
  text.className = "max-w-[200px] truncate";
  text.textContent = label;

  pill.appendChild(iconWrap);
  pill.appendChild(text);
  return pill;
}

function renderDraftIntoDom(root: HTMLElement, draft: string): void {
  const frag = document.createDocumentFragment();
  const segments = splitTextWithInlineImageRefs(draft);
  for (const seg of segments) {
    if (seg.kind === "text") {
      frag.appendChild(document.createTextNode(seg.text));
    } else {
      frag.appendChild(createInlineImagePill(seg.label, seg.contextId, seg.raw));
    }
  }
  if (draft.endsWith("\n") && draft.length > 0) {
    const br = document.createElement("br");
    br.setAttribute(TRAILING_BR_ATTR, "true");
    frag.appendChild(br);
  }
  root.replaceChildren(frag);
}

function attachComposerEditorApi(
  el: HTMLDivElement,
  isDisabled: () => boolean,
): ComposerEditorElement {
  const editor = el as ComposerEditorElement;
  Object.defineProperties(editor, {
    value: {
      configurable: true,
      get() {
        return serializeEditorDom(el);
      },
    },
    selectionStart: {
      configurable: true,
      get() {
        return getSelectionOffsets(el).start;
      },
    },
    selectionEnd: {
      configurable: true,
      get() {
        return getSelectionOffsets(el).end;
      },
    },
    disabled: {
      configurable: true,
      get() {
        return isDisabled();
      },
    },
    setSelectionRange: {
      configurable: true,
      value(start: number, end: number) {
        setDomSelectionRange(el, start, end);
      },
    },
  });
  return editor;
}

function extractClipboardFiles(data: DataTransfer): File[] {
  const direct = Array.from(data.files);
  if (direct.length > 0) return direct;
  const fromItems: File[] = [];
  for (let i = 0; i < data.items.length; i += 1) {
    const item = data.items[i];
    if (item && item.kind === "file") {
      const file = item.getAsFile();
      if (file) fromItems.push(file);
    }
  }
  return fromItems;
}

export const InlineComposerEditor = forwardRef<ComposerEditorElement, InlineComposerEditorProps>(
  function InlineComposerEditor(
    {
      value,
      onChange,
      onInlineImageRemoved,
      onPasteFiles,
      onSelectionChange,
      onFocus,
      onBlur,
      onKeyDown,
      readOnly = false,
      disabled = false,
      placeholder = "",
      className = "",
      "aria-label": ariaLabel,
      "aria-expanded": ariaExpanded,
      "aria-controls": ariaControls,
      "aria-activedescendant": ariaActiveDescendant,
    },
    forwardedRef,
  ) {
    const domRef = useRef<ComposerEditorElement | null>(null);
    const composingRef = useRef(false);
    const lastValueRef = useRef(value);
    const disabledRef = useRef(disabled);
    const onSelectionChangeRef = useRef(onSelectionChange);
    disabledRef.current = disabled;
    onSelectionChangeRef.current = onSelectionChange;

    const assignRef = useCallback(
      (node: HTMLDivElement | null) => {
        if (node) {
          const augmented = attachComposerEditorApi(node, () => disabledRef.current);
          domRef.current = augmented;
          if (typeof forwardedRef === "function") forwardedRef(augmented);
          else if (forwardedRef) forwardedRef.current = augmented;
        } else {
          domRef.current = null;
          if (typeof forwardedRef === "function") forwardedRef(null);
          else if (forwardedRef) forwardedRef.current = null;
        }
      },
      [forwardedRef],
    );

    const notifyRemovedInlineImages = useCallback(
      (prevValue: string, nextValue: string) => {
        if (!onInlineImageRemoved || !prevValue.includes("t3-context://v1/")) return;
        const prevIds = extractRemainingImageContextIds(prevValue);
        if (prevIds.size === 0) return;
        const nextIds = extractRemainingImageContextIds(nextValue);
        for (const id of prevIds) {
          if (!nextIds.has(id)) {
            onInlineImageRemoved(id, nextValue);
          }
        }
      },
      [onInlineImageRemoved],
    );

    const applySerializedChange = useCallback(
      (nextValue: string, caretStart: number, caretEnd = caretStart) => {
        const el = domRef.current;
        if (!el) return;
        const prevValue = lastValueRef.current;
        renderDraftIntoDom(el, nextValue);
        lastValueRef.current = nextValue;
        setDomSelectionRange(el, caretStart, caretEnd);
        if (nextValue !== prevValue) {
          onChange(nextValue);
          notifyRemovedInlineImages(prevValue, nextValue);
        }
        onSelectionChangeRef.current?.(el);
      },
      [notifyRemovedInlineImages, onChange],
    );

    // Sync external value changes into the DOM without disturbing typing or IME composition.
    useLayoutEffect(() => {
      const el = domRef.current;
      if (!el || composingRef.current) return;
      const currentDom = serializeEditorDom(el);
      if (currentDom !== value) {
        const wasFocused = document.activeElement === el;
        const prevOffset = wasFocused ? getSelectionOffsets(el) : null;
        renderDraftIntoDom(el, value);
        if (wasFocused && prevOffset) {
          const maxLen = value.length;
          setDomSelectionRange(
            el,
            Math.min(prevOffset.start, maxLen),
            Math.min(prevOffset.end, maxLen),
          );
        }
      }
      lastValueRef.current = value;
    }, [value]);

    // Track caret changes (arrow keys, mouse clicks) for @ / $ / / triggers.
    useEffect(() => {
      const handleSelectionChange = () => {
        const el = domRef.current;
        if (!el || composingRef.current) return;
        if (document.activeElement !== el) return;
        onSelectionChangeRef.current?.(el);
      };
      document.addEventListener("selectionchange", handleSelectionChange);
      return () => document.removeEventListener("selectionchange", handleSelectionChange);
    }, []);

    const handleInput = useCallback(() => {
      const el = domRef.current;
      if (!el || composingRef.current) return;
      const prevValue = lastValueRef.current;
      const nextValue = serializeEditorDom(el);
      lastValueRef.current = nextValue;
      // Keep placeholder / trailing newline sane when user clears everything.
      if (nextValue === "" && el.childNodes.length > 0) {
        el.replaceChildren();
      } else if (nextValue.endsWith("\n")) {
        const last = el.lastChild;
        if (!(last instanceof HTMLElement) || !last.hasAttribute(TRAILING_BR_ATTR)) {
          const sel = getSelectionOffsets(el);
          const br = document.createElement("br");
          br.setAttribute(TRAILING_BR_ATTR, "true");
          el.appendChild(br);
          setDomSelectionRange(el, sel.start, sel.end);
        }
      }
      if (nextValue !== prevValue) {
        onChange(nextValue);
        notifyRemovedInlineImages(prevValue, nextValue);
      }
      onSelectionChangeRef.current?.(el);
    }, [notifyRemovedInlineImages, onChange]);

    const handleCompositionStart = useCallback(() => {
      composingRef.current = true;
    }, []);

    const handleCompositionEnd = useCallback(() => {
      composingRef.current = false;
      handleInput();
    }, [handleInput]);

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLDivElement>) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || composingRef.current || e.nativeEvent.isComposing || readOnly || disabled) {
          return;
        }
        const el = domRef.current;
        if (!el) return;

        // Atomic Backspace / Delete on inline image pills.
        if (
          (e.key === "Backspace" || e.key === "Delete") &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          !e.shiftKey
        ) {
          const { start, end } = getSelectionOffsets(el);
          if (start === end) {
            const currentValue = serializeEditorDom(el);
            const refs = parseInlineImageRefs(currentValue).filter((r) => r.kind === "image");
            if (refs.length > 0) {
              if (e.key === "Backspace") {
                const hit = refs.find((r) => r.end === start);
                if (hit) {
                  e.preventDefault();
                  const next = currentValue.slice(0, hit.start) + currentValue.slice(hit.end);
                  applySerializedChange(next, hit.start, hit.start);
                  return;
                }
              } else {
                const hit = refs.find((r) => r.start === start);
                if (hit) {
                  e.preventDefault();
                  const next = currentValue.slice(0, hit.start) + currentValue.slice(hit.end);
                  applySerializedChange(next, hit.start, hit.start);
                  return;
                }
              }
            }
          }
        }

        // Insert literal newline instead of browser-dependent <div>/<p>/<br> markup.
        if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          const { start, end } = getSelectionOffsets(el);
          const currentValue = serializeEditorDom(el);
          const next = currentValue.slice(0, start) + "\n" + currentValue.slice(end);
          applySerializedChange(next, start + 1, start + 1);
        }
      },
      [applySerializedChange, disabled, onKeyDown, readOnly],
    );

    const handlePaste = useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>) => {
        if (readOnly || disabled) {
          e.preventDefault();
          return;
        }
        const el = domRef.current;
        if (!el) return;
        const { start, end } = getSelectionOffsets(el);
        const files = extractClipboardFiles(e.clipboardData);
        if (files.length > 0 && onPasteFiles) {
          e.preventDefault();
          onPasteFiles(files, start, end);
          return;
        }
        const plain = e.clipboardData.getData("text/plain");
        e.preventDefault();
        if (!plain) return;
        const normalized = plain.replace(/\r\n?/g, "\n");
        const currentValue = serializeEditorDom(el);
        const next = currentValue.slice(0, start) + normalized + currentValue.slice(end);
        const caret = start + normalized.length;
        applySerializedChange(next, caret, caret);
      },
      [applySerializedChange, disabled, onPasteFiles, readOnly],
    );

    const handleCopy = useCallback((e: React.ClipboardEvent<HTMLDivElement>) => {
      const el = domRef.current;
      if (!el) return;
      const { start, end } = getSelectionOffsets(el);
      if (start === end) return;
      const currentValue = serializeEditorDom(el);
      e.clipboardData.setData("text/plain", currentValue.slice(start, end));
      e.preventDefault();
    }, []);

    const handleCut = useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>) => {
        if (readOnly || disabled) {
          e.preventDefault();
          return;
        }
        const el = domRef.current;
        if (!el) return;
        const { start, end } = getSelectionOffsets(el);
        if (start === end) return;
        const currentValue = serializeEditorDom(el);
        e.clipboardData.setData("text/plain", currentValue.slice(start, end));
        e.preventDefault();
        const next = currentValue.slice(0, start) + currentValue.slice(end);
        applySerializedChange(next, start, start);
      },
      [applySerializedChange, disabled, readOnly],
    );

    return (
      <div className="relative w-full">
        {placeholder && value.length === 0 && (
          <span
            aria-hidden="true"
            className="pointer-events-none select-none absolute left-4 right-4 top-3 text-[15px] leading-relaxed text-[var(--text-muted)] truncate"
          >
            {placeholder}
          </span>
        )}
        <div
          ref={assignRef}
          role="textbox"
          aria-multiline="true"
          aria-readonly={readOnly || undefined}
          aria-label={ariaLabel}
          aria-expanded={ariaExpanded}
          aria-controls={ariaControls}
          aria-activedescendant={ariaActiveDescendant}
          contentEditable={!readOnly && !disabled}
          suppressContentEditableWarning
          spellCheck
          tabIndex={0}
          onInput={handleInput}
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={handleCompositionEnd}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onCopy={handleCopy}
          onCut={handleCut}
          onFocus={onFocus}
          onBlur={onBlur}
          onKeyUp={() => {
            const el = domRef.current;
            if (el && !composingRef.current) onSelectionChangeRef.current?.(el);
          }}
          onMouseUp={() => {
            const el = domRef.current;
            if (el && !composingRef.current) onSelectionChangeRef.current?.(el);
          }}
          className={`whitespace-pre-wrap break-words overflow-y-auto ${className}`}
        />
      </div>
    );
  },
);
