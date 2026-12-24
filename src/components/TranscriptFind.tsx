import React, { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";

export interface FindHandle {
  open(): void;
  next(direction: 1 | -1): void;
  close(): void;
}

// Search the rendered conversation only. Never rewrite React's DOM or search
// form values, hidden data, or the source of embedded tools.
function findRanges(root: HTMLElement, query: string) {
  const matches: Range[] = [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode as Text;
    if (
      !text.parentElement ||
      text.parentElement.closest("button,textarea,select,style,script,svg,[hidden],[aria-hidden=true]") ||
      text.parentElement.getClientRects().length === 0
    )
      continue;
    for (const match of text.data.matchAll(pattern)) {
      const range = document.createRange();
      range.setStart(text, match.index);
      range.setEnd(text, match.index + match[0].length);
      matches.push(range);
    }
  }
  return matches;
}

export function TranscriptFind({
  paneId,
  scroller,
  ref,
}: {
  paneId: "primary" | "secondary";
  scroller: React.RefObject<HTMLDivElement | null>;
  ref?: React.Ref<FindHandle>;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [count, setCount] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const matches = useRef<Range[]>([]);
  const indexRef = useRef(index);
  const focusOnOpen = useRef(false);
  const focus = () => {
    focusOnOpen.current = true;
    setOpen(true);
    input.current?.focus();
    input.current?.select();
  };
  function next(direction: 1 | -1) {
    if (!query) return focus();
    focusOnOpen.current = false;
    setOpen(true);
    setIndex((i) => {
      const len = matches.current.length;
      return len ? (i + direction + len) % len : 0;
    });
  }
  const close = () => {
    setOpen(false);
    scroller.current?.focus({ preventScroll: true });
  };
  React.useImperativeHandle(ref, () => ({ open: focus, next, close }));

  const name = "find-" + paneId;
  const current = name + "-current";
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root || !open || !query) {
      matches.current = [];
      if (!query) setCount(0);
      return;
    }
    const refresh = () => {
      const results = findRanges(root, query);
      matches.current = results;
      setCount(results.length);
      setIndex((i) => Math.max(0, Math.min(i, results.length - 1)));
      if (CSS.highlights) {
        const highlight = new Highlight();
        for (const range of results) highlight.add(range);
        CSS.highlights.set(name, highlight);
      }
    };
    refresh();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      if (!timer)
        timer = setTimeout(() => {
          timer = undefined;
          refresh();
          markCurrent(current, matches.current[indexRef.current]);
        }, 150);
    });
    observer.observe(root, { childList: true, characterData: true, subtree: true });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      CSS.highlights?.delete(name);
      CSS.highlights?.delete(current);
    };
  }, [open, query, scroller, name, current]);

  useLayoutEffect(() => {
    if (open && focusOnOpen.current) {
      input.current?.focus();
      input.current?.select();
    }
  }, [open]);
  useLayoutEffect(() => {
    indexRef.current = index;
    const root = scroller.current;
    const range = matches.current[index];
    if (!open || !root || !range) return;
    markCurrent(current, range);
    const rect = range.getBoundingClientRect();
    root.scrollTop += rect.top - root.getBoundingClientRect().top - (root.clientHeight - rect.height) / 2;
  }, [open, query, index, scroller, current]);

  if (!open) return null;
  return (
    <div
      role="search"
      className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[var(--bg-panel)] border-b border-[var(--border)] text-[var(--text-secondary)]"
    >
      <Search size={15} />
      <input
        ref={input}
        aria-label="Find in conversation"
        placeholder="Find in conversation"
        className="flex-1 min-w-0 outline-none text-[13px] px-1 py-1"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setIndex(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") next(e.shiftKey ? -1 : 1);
          else if (e.key === "Escape" || (e.ctrlKey && e.key === "[")) close();
          else if (e.ctrlKey && e.key === "f") focus();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      <span role="status">{query && (count ? `${index + 1} / ${count}` : "No matches")}</span>
      <button title="Previous (Shift+Enter)" className="vi-tool" disabled={!count} onClick={() => next(-1)}>
        <ChevronUp size={15} />
      </button>
      <button title="Next (Enter)" className="vi-tool" disabled={!count} onClick={() => next(1)}>
        <ChevronDown size={15} />
      </button>
      <button title="Close search (Esc)" className="vi-tool" onClick={close}>
        <X size={15} />
      </button>
    </div>
  );
}

function markCurrent(name: string, range?: Range) {
  if (!CSS.highlights) return;
  if (!range) return void CSS.highlights.delete(name);
  const highlight = new Highlight(range);
  highlight.priority = 1;
  CSS.highlights.set(name, highlight);
}
