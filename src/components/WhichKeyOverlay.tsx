import React from "react";
import type { KeyEngineState } from "../vim/types";

interface WhichKeyOverlayProps {
  readonly keyState: KeyEngineState;
}

export const WhichKeyOverlay: React.FC<WhichKeyOverlayProps> = ({ keyState }) => {
  if (keyState.hints.length === 0) return null;

  return (
    <div className="fixed bottom-10 right-4 z-40 w-[380px] max-w-[92vw] rounded-lg border border-[var(--border-focus)]/70 bg-[var(--bg-sidebar)]/95 backdrop-blur-md shadow-2xl overflow-hidden animate-in fade-in duration-100">
      <div className="px-3 py-1.5 border-b border-[var(--border)] bg-[var(--bg-elevated)] flex items-center justify-between font-mono text-[11px]">
        <span className="text-[var(--accent)] font-bold">
          {keyState.pendingKeys || "<Space>"}
        </span>
        <span className="text-[var(--text-muted)] text-[10px]">which-key · Esc cancel</span>
      </div>
      <div className="p-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 font-mono text-[11px]">
        {keyState.hints.map((hint) => (
          <div key={`${hint.key}-${hint.label}`} className="flex items-center gap-2 min-w-0">
            <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-status)] border border-[var(--border)] text-[var(--amber)] font-semibold text-[10.5px] shrink-0">
              {hint.key}
            </kbd>
            <span className="text-[var(--text-secondary)] truncate">{hint.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
};
