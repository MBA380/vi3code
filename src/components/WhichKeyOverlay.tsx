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
      role="region"
      aria-label="Pending keybinding shortcuts"
      className="fixed bottom-10 right-4 z-40 w-[430px] max-w-[92vw] max-h-[calc(100vh-64px)] flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)]/92 backdrop-blur-xl shadow-2xl overflow-hidden"
    >
      <div className="px-3.5 py-2.5 border-b border-[var(--border)]/80 bg-[var(--bg-sidebar)]/40 flex items-center justify-between text-xs">
        <span className="font-medium text-[var(--text-primary)] flex items-center gap-2">
          <kbd className="px-1.5 py-0.5 rounded-md border border-[var(--accent)]/40 bg-[var(--accent-soft)] font-mono text-[11px] text-[var(--accent)] font-semibold shadow-sm">
            {keyState.pendingKeys}
          </kbd>
          <span>Shortcuts</span>
        </span>
        <button
          type="button"
          className="flex items-center gap-1.5 px-1.5 py-0.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
          onClick={() => onKey("Escape")}
          title="Cancel (Esc)"
        >
          <kbd className="px-1 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] font-mono text-[10px]">
            Esc
          </kbd>
          <X size={14} />
        </button>
      </div>
      <div className="p-2 grid grid-cols-1 min-[410px]:grid-cols-2 gap-1 overflow-y-auto text-[12.5px]">
        {keyState.hints.map((hint) => (
          <button
            key={hint.key}
            type="button"
            title={hint.label}
            onClick={() => onKey(hint.key)}
            className="flex items-center gap-2 min-w-0 rounded-lg hover:bg-[var(--bg-hover)]/80 px-2 py-1.5 transition-colors cursor-pointer text-left"
          >
            <kbd className="min-w-6 px-1.5 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] font-mono font-medium text-[var(--text-primary)] text-[11px] text-center shrink-0">
              {hint.key}
            </kbd>
            <span className="text-[var(--text-secondary)] truncate">{hint.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
