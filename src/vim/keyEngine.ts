import type { KeyEngineState, KeyEventLike, PaneId, VimAction, WhichKeyHint } from "./types";

export const INITIAL_KEY_ENGINE_STATE: KeyEngineState = {
  pendingKeys: "", countBuffer: "", leaderActive: false, hints: [],
};

type Binding = readonly [key: string, label: string, action: VimAction];
function hints(bindings: readonly Binding[]): readonly WhichKeyHint[] {
  return bindings.map(([key, label]) => ({ key, label }));
}

const leader: Binding[] = [
  ["Space", "Fuzzy Switcher", { type: "modal.open", modal: "fuzzy" }],
  ["f", "Find Thread/Project", { type: "modal.open", modal: "fuzzy" }],
  ["/", "Search All Threads", { type: "modal.open", modal: "thread-search" }],
  ["b", "Browser Preview", { type: "inspector.toggle", tab: "browser" }],
  ["g", "Project Grep", { type: "inspector.grep" }],
  ["G", "Git Branches", { type: "modal.open", modal: "git-branch" }],
  ["P", "Add Project", { type: "modal.open", modal: "add-project" }],
  ["n", "New Thread", { type: "thread.new" }],
  ["w", "New Worktree", { type: "thread.new", worktree: true }],
  ["v", "Vertical Split", { type: "workspace.splitVertical" }],
  ["d", "Diff Inspector", { type: "inspector.toggle", tab: "diff" }],
  ["t", "Terminal Drawer", { type: "inspector.toggle", tab: "terminal" }],
  ["e", "Toggle Sidebar", { type: "sidebar.toggle" }],
  ["i", "Thread details", { type: "modal.open", modal: "details" }],
  ["u", "Usage indicator", { type: "modal.open", modal: "usage" }],
  ["U", "Full usage", { type: "modal.open", modal: "usage-report" }],
  ["m", "Model Picker", { type: "modal.open", modal: "models" }],
  ["M", "Move thread to project", { type: "thread.moveProject" }],
  ["D", "Delete thread", { type: "thread.delete" }],
  ["p", "Toggle Plan Mode", { type: "thread.toggleInteractionMode" }],
  ["a", "Next Attention", { type: "workspace.nextAttention", direction: 1 }],
  ["s", "Settle Thread", { type: "thread.settleToggle" }],
  ["S", "Settle & Advance", { type: "thread.settleAndAdvance" }],
  ["T", "Thread Group", { type: "thread.group" }],
  ["V", "Voice input", { type: "thread.voiceToggle" }],
  [",", "Settings", { type: "modal.open", modal: "settings" }],
  ["c", "Connection", { type: "modal.open", modal: "connection" }],
  ["?", "Help", { type: "modal.open", modal: "help" }],
];
const focus: Binding[] = [
  ["h", "Focus left", { type: "focus.direction", direction: "left" }],
  ["j", "Focus down", { type: "focus.direction", direction: "down" }],
  ["k", "Focus up", { type: "focus.direction", direction: "up" }],
  ["l", "Focus right", { type: "focus.direction", direction: "right" }],
];
const altFocus = focus.filter(([key]) => key === "h" || key === "l");
const windows: Binding[] = [
  ...focus,
  ["v", "Split vertical", { type: "workspace.splitVertical" }],
  ["c", "Close active pane", { type: "workspace.closeSplit" }],
  ["q", "Close active pane", { type: "workspace.closeSplit" }],
  ["o", "Toggle maximize", { type: "workspace.maximize" }],
  ["x", "Swap splits", { type: "workspace.swapSplits" }],
  ["=", "Equalize splits", { type: "workspace.equalizeSplits" }],
  ["w", "Next pane", { type: "focus.cycle", direction: 1 }],
  ["Ctrl+w", "Next pane", { type: "focus.cycle", direction: 1 }],
  ["W", "Cycle backward", { type: "focus.cycle", direction: -1 }],
  ["p", "Previously focused pane", { type: "focus.previous" }],
  ["1", "Focus sidebar", { type: "focus.paneById", pane: "sidebar" }],
  ["2", "Focus primary", { type: "focus.paneById", pane: "primary" }],
  ["3", "Focus secondary", { type: "focus.paneById", pane: "secondary" }],
  ["4", "Focus inspector", { type: "focus.paneById", pane: "inspector" }],
];
const go: Binding[] = [
  ["g", "Top", { type: "cursor.top" }],
  ["d", "Diff", { type: "inspector.toggle", tab: "diff" }],
  ["b", "Browser Preview", { type: "inspector.toggle", tab: "browser" }],
  ["f", "Files", { type: "inspector.toggle", tab: "files" }],
  ["t", "Terminal", { type: "inspector.toggle", tab: "terminal" }],
];
const folds: Binding[] = [
  ["t", "Align at top", { type: "cursor.align", position: "start" }],
  ["z", "Center selection", { type: "cursor.align", position: "center" }],
  ["b", "Align at bottom", { type: "cursor.align", position: "end" }],
  ["a", "Toggle fold", { type: "fold.toggle" }],
  ["o", "Open fold", { type: "fold.open" }],
  ["c", "Close fold", { type: "fold.close" }],
  ["R", "Open all", { type: "fold.openAll" }],
  ["M", "Close all", { type: "fold.closeAll" }],
];
function jumps(direction: 1 | -1, pane?: PaneId): Binding[] {
  const attention: Binding = ["a", "Attention", { type: "workspace.nextAttention", direction }];
  if (pane === "sidebar") return [
    attention,
    ["p", "Project, group or shelf", { type: "cursor.jumpSection", kind: "heading", direction }],
    ["m", "Thread", { type: "cursor.jumpSection", kind: "message", direction }],
  ];
  if (pane === "inspector") return [
    attention,
    ["c", "Diff hunk", { type: "cursor.jumpSection", kind: "hunk", direction }],
  ];
  return [
    attention,
    ["u", "Your prompt", { type: "cursor.jumpSection", kind: "prompt", direction }],
    ["q", "Queued prompt", { type: "cursor.jumpSection", kind: "queue", direction }],
    ["m", "Message", { type: "cursor.jumpSection", kind: "message", direction }],
    ["t", "Tool", { type: "cursor.jumpSection", kind: "tool", direction }],
    ["e", "Error", { type: "cursor.jumpSection", kind: "error", direction }],
    ["c", "File change / diff hunk", { type: "cursor.jumpSection", kind: "hunk", direction }],
  ];
}
const common: Binding[] = [
  ["?", "Help", { type: "modal.open", modal: "help" }],
  ["G", "Bottom", { type: "cursor.bottom" }],
  ["Ctrl+d", "Half page down", { type: "cursor.halfPage", direction: 1 }],
  ["Ctrl+u", "Half page up", { type: "cursor.halfPage", direction: -1 }],
  ["Ctrl+o", "Jump back", { type: "history.jump", direction: -1 }],
  ["Ctrl+i", "Jump forward", { type: "history.jump", direction: 1 }],
  ["Ctrl+Shift+T", "Reopen closed view", { type: "view.reopenClosed" }],
  [":", "Command", { type: "mode.command" }],
  ["/", "Search", { type: "mode.search" }],
  ["N", "Previous match", { type: "search.next", direction: -1 }],
];
const sidebar: Binding[] = [
  ["Enter", "Open selected", { type: "sidebar.openSelected" }],
  ["l", "Expand / enter child / open", { type: "fold.open" }],
  ["h", "Collapse / go to parent", { type: "fold.close" }],
  ["v", "Open in split", { type: "sidebar.openSelected", split: true }],
  ["n", "New thread", { type: "thread.new" }],
  ["W", "New worktree", { type: "thread.new", worktree: true }],
  ["p", "Toggle pin", { type: "thread.pinToggle" }],
  ["s", "Toggle settled", { type: "thread.settleToggle" }],
  ["Z", "Snooze / Wake (1h)", { type: "thread.snoozeToggle" }],
  ["t", "Tags…", { type: "modal.open", modal: "thread-tags" }],
  ["P", "Move to project…", { type: "modal.open", modal: "move-workspace" }],
  ["m", "Move / Add to group", { type: "thread.group" }],
  ["U", "Remove from group", { type: "thread.ungroup" }],
  ["M", "Tree / Activity", { type: "sidebar.toggleViewMode" }],
  ["F", "Fork Thread", { type: "thread.fork" }],
  ["u", "Mark Unread", { type: "thread.markUnread" }],
  ["D", "Delete Thread", { type: "thread.delete" }],
  ["x", "Archive", { type: "thread.archive" }],
  ["r", "Rename", { type: "thread.rename" }],
  ["f", "Cycle filter", { type: "sidebar.cycleFilter" }],
  ["Tab", "Next filter", { type: "sidebar.cycleFilter", direction: 1 }],
  ["Shift+Tab", "Previous filter", { type: "sidebar.cycleFilter", direction: -1 }],
];
const reading: Binding[] = [
  ["n", "Next match", { type: "search.next", direction: 1 }],
];
const transcript: Binding[] = [
  ["H", "First visible row", { type: "cursor.viewport", position: "start" }],
  ["M", "Middle visible row", { type: "cursor.viewport", position: "center" }],
  ["L", "Last visible row", { type: "cursor.viewport", position: "end" }],
  ["Ctrl+f", "Find in conversation", { type: "search.transcript" }],
  ...reading,
  ["Enter", "Toggle fold / edit queued prompt", { type: "fold.toggle" }],
  ["l", "Expand / enter child", { type: "fold.open" }],
  ["h", "Close fold", { type: "fold.close" }],
  ["i", "Compose", { type: "mode.insert", position: "end" }],
  ["a", "Append", { type: "mode.insert", position: "end" }],
  ["o", "Compose", { type: "mode.insert", position: "end" }],
  ["I", "Compose at start", { type: "mode.insert", position: "start" }],
  ["S", "Stop", { type: "thread.stop" }],
  ["Ctrl+c", "Stop", { type: "thread.stop" }],
  ["Ctrl+Enter", "Send queued now (steer)", { type: "thread.sendQueuedNow" }],
  ["Meta+Enter", "Send queued now (steer)", { type: "thread.sendQueuedNow" }],
  ["A", "Approve", { type: "thread.approve" }],
  ["D", "Decline", { type: "thread.decline" }],
  ["Y", "Yank", { type: "thread.yank" }],
];
const inspector: Binding[] = [
  ...reading,
  ["Enter", "Open folder / focus terminal", { type: "fold.toggle" }],
  ["h", "Parent folder", { type: "fold.close" }],
  ["l", "Enter folder / select file", { type: "fold.open" }],
  ["i", "Focus filter, terminal or address", { type: "mode.insert", position: "end" }],
  ["a", "Focus terminal", { type: "mode.insert", position: "end" }],
  ["Tab", "Next tab", { type: "inspector.nextTab" }],
  ["Shift+Tab", "Previous tab", { type: "inspector.prevTab" }],
  ["q", "Close inspector", { type: "inspector.toggle" }],
];

export const LEADER_HINTS = hints(leader);
export const CTRL_W_HINTS = hints(windows);
export const G_PREFIX_HINTS = hints(go);
const prefixes = new Map<string, { bindings: Binding[]; hints: readonly WhichKeyHint[] }>([
  ["Space", { bindings: leader, hints: LEADER_HINTS }],
  ["Ctrl+w", { bindings: windows, hints: CTRL_W_HINTS }],
  ["g", { bindings: go, hints: G_PREFIX_HINTS }],
]);
for (const [key, bindings] of [["z", folds], ["]", jumps(1)], ["[", jumps(-1)]] as const) {
  prefixes.set(key, { bindings, hints: hints(bindings) });
}

function prefixFor(key: string, pane: PaneId) {
  if ((key === "[" || key === "]") && (pane === "sidebar" || pane === "inspector")) {
    const bindings = jumps(key === "[" ? -1 : 1, pane);
    return { bindings, hints: hints(bindings) };
  }
  return prefixes.get(key);
}

export const ALL_KEYBINDINGS_REFERENCE = [
  { category: "Normal", bindings: [
    { key: "Esc / Ctrl+[", label: "Cancel" },
    { key: "Alt+v", label: "Toggle voice dictation" },
    { key: "[count] G / gg", label: "Go to row number" },
    { key: "[count] j / ↓", label: "Move down" },
    { key: "[count] k / ↑", label: "Move up" },
    { key: "[count] Shift+J / K", label: "Scroll down / up · hold to accelerate" },
    { key: "Alt+1–9 / g1–9", label: "Select thread" },
    ...hints(common), ...hints(focus).map(h => ({ ...h, key: "Ctrl+" + h.key })),
    ...hints(altFocus).map(h => ({ ...h, key: "Alt+" + h.key })),
  ] },
  ...Array.from(prefixes, ([category, prefix]) => ({ category, bindings: prefix.hints })),
  { category: "Search & commands", bindings: [
    { key: "Ctrl+j/k or Ctrl+n/p", label: "Next / previous result" },
    { key: "Enter / Shift+Enter", label: "Open thread / split" },
    { key: "Tab in /", label: "Keep sidebar filter" },
    { key: "Tab in :", label: "Complete command" },
    { key: "/ in ?", label: "Filter shortcuts" },
  ] },
  { category: "Sidebar", bindings: [
    ...hints(sidebar),
    { key: "]p / [p", label: "Next / previous project, group or shelf" },
    { key: "]m / [m", label: "Next / previous thread" },
    { key: "dd", label: "Archive" },
  ] },
  { category: "Transcript", bindings: [...hints(transcript), { key: "yy", label: "Yank" }] },
  { category: "Inspector", bindings: [
    ...hints(inspector),
    { key: "Shift+Esc / Ctrl+\\ Ctrl+n", label: "Terminal → NORMAL" },
    { key: "Shift+Esc / Alt+Esc / F6", label: "Browser → NORMAL" },
    { key: "Ctrl+h (terminal / browser)", label: "Leave → Chat" },
    { key: "Ctrl+l (in browser)", label: "Focus URL bar" },
  ] },
] as const;

function lookup(bindings: Binding[], key: string) {
  return bindings.find(([candidate]) => candidate === key)?.[2] ?? null;
}

export function processNormalKey(
  state: KeyEngineState, event: KeyEventLike, activePane: PaneId,
): { state: KeyEngineState; action: VimAction | null; consumed: boolean } {
  const { pendingKeys, countBuffer } = state;
  const finish = (action: VimAction | null) => ({
    state: INITIAL_KEY_ENGINE_STATE, action, consumed: action !== null,
  });
  const wait = (next: KeyEngineState) => ({ state: next, action: null, consumed: true });
  // Modifier keydowns precede printable keys such as ? and R.
  if (["Shift", "Control", "Alt", "Meta"].includes(event.key)) {
    return { state, action: null, consumed: false };
  }
  if (event.key === "Escape" || event.key === "Esc" || (event.ctrlKey && event.key === "[")) {
    return finish({ type: "mode.normal" });
  }
  if (event.metaKey && (event.key !== "Enter" || event.ctrlKey || event.altKey)) return finish(null);
  const key = event.key === " " ? "Space" : event.key;
  const index = /^[1-9]$/.test(key);
  if (event.altKey) {
    if (event.ctrlKey || event.shiftKey) return finish(null);
    // Option may produce a symbol on macOS even though the physical key is H or L.
    const altKey = event.code === "KeyH" || (!event.code && key === "˙") ? "h"
      : event.code === "KeyL" || (!event.code && key === "¬") ? "l" : key;
    return finish(index && !pendingKeys && !countBuffer
      ? { type: "workspace.selectThreadIndex", index: Number(key) } : lookup(altFocus, altKey));
  }
  const stroke = event.ctrlKey && event.shiftKey && key.toLowerCase() === "t"
    ? "Ctrl+Shift+T"
    : event.ctrlKey && event.shiftKey && key.toLowerCase() === "i"
      ? "Ctrl+Shift+I"
      : event.ctrlKey ? "Ctrl+" + key
        : event.metaKey ? "Meta+" + key
          : event.shiftKey && key === "Tab" ? "Shift+Tab" : key;
  if (event.ctrlKey) {
    const navigation = lookup(focus, key);
    if (navigation) return finish(navigation);
  }
  const pane = activePane === "sidebar" ? sidebar : activePane === "inspector" ? inspector : transcript;
  const count = Math.min(Number(countBuffer || "1"), Number.MAX_SAFE_INTEGER);
  if (countBuffer && ((!pendingKeys && stroke === "G") || (pendingKeys === "g" && stroke === "g"))) {
    return finish({ type: "cursor.line", index: count - 1 });
  }
  if (pendingKeys) {
    if (pendingKeys === "g" && index && !event.ctrlKey) {
      return finish({ type: "workspace.selectThreadIndex", index: Number(key) });
    }
    if (pendingKeys === "d" && stroke === "d" && pane === sidebar) return finish({ type: "thread.archive" });
    if (pendingKeys === "y" && stroke === "y" && pane === transcript) return finish({ type: "thread.yank" });
    const action = lookup(prefixFor(pendingKeys, activePane)?.bindings ?? [], stroke);
    return finish(countBuffer && action?.type === "cursor.jumpSection" ? { ...action, count } : action);
  }
  if (!event.ctrlKey && (index || (key === "0" && countBuffer))) {
    return wait({ ...state, countBuffer: countBuffer + key });
  }
  const prefix = prefixFor(stroke, activePane);
  if (prefix || (pane === sidebar && stroke === "d") || (pane === transcript && stroke === "y")) {
    return wait({ ...state, pendingKeys: stroke, leaderActive: stroke === "Space", hints: prefix?.hints ?? [] });
  }
  if (["j", "k", "ArrowDown", "ArrowUp"].includes(stroke)) {
    return finish({ type: "cursor.move", delta: stroke === "j" || stroke === "ArrowDown" ? count : -count });
  }
  if (stroke === "J" || stroke === "K") {
    return finish({ type: "cursor.scroll", delta: stroke === "J" ? count : -count });
  }
  if ((stroke === "ArrowLeft" || stroke === "ArrowRight") && pane !== inspector) {
    return finish(lookup(pane, stroke === "ArrowLeft" ? "h" : "l"));
  }
  return finish(lookup(common, stroke) ?? lookup(pane, stroke));
}
