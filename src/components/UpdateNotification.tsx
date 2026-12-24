import React from "react";
import { ArrowUpCircle, ExternalLink, X } from "lucide-react";
import type { UpdateInfo } from "../protocol/updateChecker";

interface UpdateNotificationProps {
  readonly update: UpdateInfo;
  readonly onOpenRelease: (url: string) => void;
  readonly onDismiss: (version: string) => void;
}

export const UpdateNotification: React.FC<UpdateNotificationProps> = React.memo(
  ({ update, onOpenRelease, onDismiss }) => {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-9 right-4 z-40 w-[min(360px,calc(100vw-2rem))] rounded-lg border border-[var(--accent)]/60 bg-[var(--bg-elevated)] shadow-xl p-3 text-xs"
      >
        <div className="flex items-start gap-2.5">
          <ArrowUpCircle className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--text-primary)] truncate">
                Update available: {update.tagName}
              </span>
              <button
                type="button"
                aria-label="Dismiss update notification"
                onClick={() => onDismiss(update.latestVersion)}
                className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="mt-0.5 text-[11px] font-mono text-[var(--text-muted)]">
              v{update.currentVersion} → {update.tagName}
            </p>
            {update.notes && (
              <p className="mt-1.5 text-[11px] text-[var(--text-secondary)] line-clamp-2 [overflow-wrap:anywhere]">
                {update.notes}
              </p>
            )}
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (/^https:\/\//i.test(update.url)) onOpenRelease(update.url);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[var(--accent)] text-[var(--bg-status)] font-semibold hover:opacity-90 cursor-pointer"
              >
                <span>View Release</span>
                <ExternalLink className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onDismiss(update.latestVersion)}
                className="px-2 py-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
              >
                Later
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  },
);
