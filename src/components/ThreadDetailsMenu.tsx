import { useLayoutEffect, useRef, useState } from "react";
import { Check, GripVertical, RotateCcw } from "lucide-react";
import { workspaceStore } from "../state/store";
import { updatePreferences, useDevicePreferences, type DevicePreferences } from "../state/preferences";
import {
  blockOrder,
  items,
  moveBlock,
  resetDetails,
  toggleItem,
  visibility,
  type Block,
} from "../state/threadDetails";

export function ThreadDetailsMenu() {
  const ref = useRef<HTMLDialogElement>(null);
  const prefs = useDevicePreferences();
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const [pending, setPending] = useState<DevicePreferences>();
  const pendingRef = useRef<DevicePreferences>({});
  const settings = pending ?? prefs;
  const visible = visibility(settings);
  const order = blockOrder(settings.threadDetailsOrder);
  const dragged = useRef<Block | null>(null);
  const [target, setTarget] = useState<Block>();
  const revision = useRef(0);
  const close = () => workspaceStore.setActiveModal(null);
  function save(patch: DevicePreferences) {
    const current = ++revision.current;
    pendingRef.current = { ...pendingRef.current, ...patch };
    setPending({ ...prefsRef.current, ...pendingRef.current });
    void updatePreferences(patch)
      .catch(() => workspaceStore.pushToast("Could not save thread details", "error"))
      .finally(() => {
        if (revision.current === current) {
          pendingRef.current = {};
          setPending(undefined);
        }
      });
  }
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!el.open) el.showModal();
    const position = () => {
      const anchor = document.querySelector("[data-details-trigger]")?.getBoundingClientRect();
      el.style.top =
        Math.max(8, Math.min(innerHeight - el.offsetHeight - 8, (anchor?.bottom ?? 54) + 6)) + "px";
      el.style.right =
        Math.max(8, Math.min(innerWidth - el.offsetWidth - 8, anchor ? innerWidth - anchor.right : 14)) +
        "px";
    };
    position();
    window.addEventListener("resize", position);
    el.querySelector("button")?.focus();
    return () => {
      window.removeEventListener("resize", position);
      if (el.open) el.close();
    };
  }, []);
  const byBlock = order.flatMap((block) => items.filter((item) => item[3] === block));
  // Keep the item list in T3's canonical order until the user moves a block.
  const rows = order.join() === blockOrder().join() ? items : byBlock;
  return (
    <dialog
      ref={ref}
      className="vi-details-menu"
      aria-label="Show in thread details"
      onCancel={close}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        const buttons = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
        );
        const pos = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "Enter" && pos >= 0) {
          e.preventDefault();
          if (!e.repeat) buttons[pos].click();
          return;
        }
        const delta =
          e.key === "ArrowDown" || e.key === "j" || e.key === "J"
            ? 1
            : e.key === "ArrowUp" || e.key === "k" || e.key === "K"
              ? -1
              : 0;
        if (!delta && e.key !== "Home" && e.key !== "End") return;
        if (!buttons.length) return;
        e.preventDefault();
        const block = rows[pos]?.[3];
        if (e.shiftKey && block && delta) {
          const other = order[order.indexOf(block) + delta];
          if (other) save(moveBlock(settings.threadDetailsOrder, block, other));
          if (pos >= 0 && buttons[pos]) {
            const btn = buttons[pos];
            requestAnimationFrame(() => btn.scrollIntoView({ block: "nearest" }));
          }
          return;
        }
        buttons[
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? buttons.length - 1
              : (pos + delta + buttons.length) % buttons.length
        ]?.focus();
      }}
    >
      <div role="menu" aria-label="Show in thread details">
        <div className="vi-details-caption">Show in thread details</div>
        {rows.map(([id, label, , block]) => (
          <button
            key={id}
            role="menuitemcheckbox"
            aria-checked={visible[id]}
            draggable
            onDragStart={(e) => {
              dragged.current = block;
              e.dataTransfer.setData("text/plain", label);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              if (dragged.current) {
                e.preventDefault();
                setTarget(block);
              }
            }}
            data-target={target === block || undefined}
            onDrop={(e) => {
              e.preventDefault();
              if (dragged.current) save(moveBlock(settings.threadDetailsOrder, dragged.current, block));
              dragged.current = null;
              setTarget(undefined);
            }}
            onDragEnd={() => {
              dragged.current = null;
              setTarget(undefined);
            }}
            onClick={() => save(toggleItem(settings, id))}
          >
            <Check size={14} style={{ opacity: visible[id] ? 1 : 0 }} />
            <span>{label}</span>
            <span className="vi-grip" title="Drag or press Shift + ↑ / ↓ to reorder sections">
              <GripVertical size={14} />
            </span>
          </button>
        ))}
        <hr />
        <button
          role="menuitem"
          disabled={
            items.every(([id, , initial]) => visible[id] === initial) && order.join() === blockOrder().join()
          }
          onClick={() => {
            save(resetDetails);
            ref.current?.querySelector("button")?.focus();
          }}
        >
          <RotateCcw size={13} />
          Reset to default
        </button>
      </div>
    </dialog>
  );
}
