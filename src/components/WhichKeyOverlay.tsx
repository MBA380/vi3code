import React from "react";
import { X } from "lucide-react";
import type { KeyEngineState } from "../vim/types";

interface WhichKeyOverlayProps {
  readonly keyState: KeyEngineState;
  readonly onKey: (key: string) => void;
}

export const WhichKeyOverlay: React.FC<WhichKeyOverlayProps> = ({ keyState, onKey }) => {
  if (keyState.hints.length === 0) return null;

  return (
    <div
      data-which-key
      className="fixed bottom-10 right-4 z-40 w-[430px] max-w-[92vw] max-h-[calc(100vh-64px)] flex flex-col rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl"
    >
      <div className="px-3 py-2 border-b border-[var(--border)] flex items-center justify-between text-xs">
        <span className="font-medium flex items-center gap-2">
          <kbd className="text-[var(--accent)] font-semibold">{keyState.pendingKeys}</kbd> Shortcuts
        </span>
        <button
          className="flex items-center gap-1.5 px-1 py-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          onClick={() => onKey("Escape")}
          title="Cancel (Esc)"
        >
          <kbd>Esc</kbd>
          <X size={14} />
        </button>
      </div>
      <div className="p-2 grid grid-cols-1 min-[410px]:grid-cols-2 gap-x-1 overflow-y-auto text-[13px]">
        {keyState.hints.map((hint) => (
          <button
            key={hint.key}
            title={hint.label}
            onClick={() => onKey(hint.key)}
            className="flex items-center gap-2 min-w-0 rounded-lg hover:bg-[var(--bg-hover)] p-1.5"
          >
            <kbd className="min-w-6 px-1.5 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-strong)] text-[11px] shrink-0">
              {hint.key}
            </kbd>
            <span className="text-[var(--text-secondary)] truncate">{hint.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
