import { Check, ChevronDown, Shield } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RuntimeMode } from "../protocol/types";
import { RUNTIME_MODE_LABELS, workspaceStore } from "../state/store";

export function PermissionMenu({
  modes,
  current,
  threadId,
}: {
  modes: RuntimeMode[];
  current?: string | null;
  threadId: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<DOMRect>();
  const label = current
    ? (RUNTIME_MODE_LABELS[current as RuntimeMode] ?? current)
    : "Runtime";
  function close() {
    setAnchor(undefined);
    trigger.current?.focus();
  }
  useEffect(() => {
    if (!anchor) return;
    const list = menu.current!;
    (
      list.querySelector<HTMLButtonElement>('[aria-checked="true"]') ??
      list.querySelector("button")
    )?.focus();
    function outside(e: Event) {
      if (
        !list.contains(e.target as Node) &&
        !trigger.current?.contains(e.target as Node)
      )
        setAnchor(undefined);
    }
    const resize = () => setAnchor(undefined);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("resize", resize);
    };
  }, [anchor]);
  return (
    <>
      <button
        ref={trigger}
        className="vi-tool"
        title={
          label +
          (modes.length > 1 ? " · Change permissions" : " · Fixed by provider")
        }
        aria-label={"Runtime permissions · " + label}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        disabled={modes.length < 2}
        onClick={(e) =>
          setAnchor(
            anchor ? undefined : e.currentTarget.getBoundingClientRect(),
          )
        }
      >
        <Shield size={14} />
        <span className="vi-mode-label">{label}</span>
        {modes.length > 1 && <ChevronDown size={12} />}
      </button>
      {anchor &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            aria-label="Runtime permissions"
            className="fixed z-[120] w-52 rounded-xl shadow-xl bg-[var(--bg-panel)] text-[var(--text-primary)] border border-[var(--border)] p-1 text-[13px]"
            style={{
              left: Math.max(6, Math.min(anchor.left, innerWidth - 214)),
              bottom: innerHeight - anchor.top + 6,
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") {
                e.preventDefault();
                close();
              }
              const rows = Array.from(
                e.currentTarget.querySelectorAll("button"),
              );
              const index = rows.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              const next = (
                {
                  j: index + 1,
                  ArrowDown: index + 1,
                  k: index - 1,
                  ArrowUp: index - 1,
                  Home: 0,
                  End: rows.length - 1,
                } as Record<string, number>
              )[e.key];
              if (next !== undefined) {
                e.preventDefault();
                if (!rows.length) return;
                rows[(next + rows.length) % rows.length]?.focus();
              }
            }}
          >
            {modes.map((mode) => (
              <button
                key={mode}
                role="menuitemradio"
                aria-checked={mode === current}
                className="w-full rounded-lg px-3 py-2 flex justify-between items-center hover:bg-[var(--bg-hover)] focus:bg-[var(--accent-soft)] focus:outline-none cursor-pointer"
                onClick={() => {
                  close();
                  if (mode !== current)
                    void workspaceStore.updateThread(threadId, {
                      type: "runtimeMode",
                      mode,
                    });
                }}
              >
                {RUNTIME_MODE_LABELS[mode]}
                {mode === current && (
                  <Check size={15} className="text-[var(--accent)]" />
                )}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
