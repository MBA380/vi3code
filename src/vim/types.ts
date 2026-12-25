export type VimMode = "NORMAL" | "INSERT" | "COMMAND" | "SEARCH";
export type PaneId = "sidebar" | "primary" | "secondary" | "inspector";
export type PaneRegion =
  | "sidebar-list"
  | "transcript" | "composer" | "queue-editor" | "find"
  | "diff-list" | "diff-preview"
  | "files-filter" | "files-list" | "files-preview"
  | "browser-address" | "browser-viewport"
  | "terminal-sessions" | "terminal";
export type InspectorTab = "diff" | "files" | "browser" | "terminal";
export type ThemeId = "tokyo-night" | "catppuccin" | "gruvbox" | "obsidian";
export type SidebarFilter = "all" | "active" | "running" | "attention" | "snoozed" | "archived";
export type SidebarViewMode = "tree" | "activity";

export type VimAction =
  | { type: "focus.pane"; direction: "left" | "right" | "up" | "down" }
  | { readonly type: "focus.direction"; readonly direction: "left" | "right" | "up" | "down" }
  | { readonly type: "focus.cycle"; readonly direction: 1 | -1 }
  | { readonly type: "focus.previous" }
  | { readonly type: "focus.paneById"; readonly pane: PaneId }
  | { readonly type: "workspace.swapSplits" }
  | { readonly type: "workspace.equalizeSplits" }
  | { readonly type: "workspace.maximize" }
  | { type: "workspace.splitVertical" }
  | { type: "workspace.closeSplit" }
  | { type: "workspace.toggleZen" }
  | { type: "workspace.selectThreadIndex"; index: number }
  | { type: "workspace.nextAttention"; direction: 1 | -1 }
  | { type: "cursor.move"; delta: number }
  | { type: "cursor.scroll"; delta: number }
  | { type: "cursor.top" }
  | { type: "cursor.line"; index: number }
  | { type: "cursor.viewport" | "cursor.align"; position: "start" | "center" | "end" }
  | { type: "cursor.bottom" }
  | { type: "cursor.halfPage"; direction: 1 | -1 }
  | { type: "cursor.jumpSection"; kind: "message" | "tool" | "error" | "hunk" | "prompt" | "queue" | "heading"; direction: 1 | -1; count?: number }
  | { type: "fold.toggle" }
  | { type: "fold.open" }
  | { type: "fold.close" }
  | { type: "fold.openAll" }
  | { type: "fold.closeAll" }
  | { type: "sidebar.openSelected"; split?: boolean }
  | { type: "sidebar.toggle" }
  | { readonly type: "sidebar.cycleFilter"; readonly direction?: 1 | -1 }
  | { type: "sidebar.toggleViewMode" }
  | { type: "thread.new"; worktree?: boolean }
  | { type: "thread.pinToggle" }
  | { type: "thread.settleToggle" }
  | { readonly type: "thread.settleAndAdvance" }
  | { type: "thread.snoozeToggle" }
  | { type: "thread.archive" }
  | { type: "thread.delete" }
  | { readonly type: "thread.moveProject" }
  | { type: "thread.fork" }
  | { type: "thread.markUnread" }
  | { type: "thread.rename" }
  | { type: "thread.group" }
  | { type: "thread.ungroup" }
  | { type: "thread.stop" }
  | { type: "thread.yank" }
  | { type: "thread.approve" }
  | { type: "thread.decline" }
  | { readonly type: "thread.sendQueuedNow" }
  | { type: "thread.voiceToggle" }
  | { type: "mode.insert"; position?: "end" | "start" }
  | { type: "mode.normal" }
  | { type: "mode.command"; initial?: string }
  | { type: "mode.search" }
  | { type: "search.transcript" }
  | { type: "search.next"; direction: 1 | -1 }
  | { type: "inspector.toggle"; tab?: InspectorTab }
  | { type: "inspector.nextTab" }
  | { readonly type: "inspector.prevTab" }
  | { type: "inspector.grep" }
  | {
      type: "modal.open";
      modal:
        | "fuzzy"
        | "models"
        | "settings"
        | "details"
        | "sidebar-rows"
        | "usage"
        | "usage-report"
        | "connection"
        | "help"
        | "new-thread"
        | "new-worktree"
        | "add-project"
        | "git-branch"
        | "thread-search"
        | "thread-tags"
        | "move-workspace";
    }
  | { readonly type: "history.jump"; readonly direction: -1 | 1 }
  | { readonly type: "view.reopenClosed" }
  | { readonly type: "composer.stash" }
  | { type: "thread.toggleInteractionMode" };

export interface WhichKeyHint {
  key: string;
  label: string;
  group?: string;
}

export interface KeyEngineState {
  pendingKeys: string;
  countBuffer: string;
  leaderActive: boolean;
  hints: readonly WhichKeyHint[];
}

export interface KeyEventLike {
  code?: string;
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}
