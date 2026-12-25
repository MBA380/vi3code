import type { InspectorTab, PaneId } from "./types";

export const MAX_JUMP_ENTRIES = 100;

export interface JumpEntry {
  readonly threadId: string;
  readonly pane: PaneId;
  readonly inspectorTab?: InspectorTab;
  readonly filePath?: string;
  readonly line?: number;
}

export interface JumpListState {
  readonly entries: readonly JumpEntry[];
  readonly index: number;
}

export const INITIAL_JUMP_LIST: JumpListState = {
  entries: [],
  index: -1,
};

export function sameJumpEntry(a: JumpEntry, b: JumpEntry): boolean {
  return (
    a.threadId === b.threadId &&
    a.pane === b.pane &&
    a.inspectorTab === b.inspectorTab &&
    a.filePath === b.filePath &&
    a.line === b.line
  );
}

/**
 * Records a jump entry. Truncates forward history after `index`, deduplicates consecutive
 * identical entries, and caps the ring at `MAX_JUMP_ENTRIES` (100).
 */
export function pushJump(state: JumpListState, entry: JumpEntry): JumpListState {
  const current = state.index >= 0 ? state.entries[state.index] : undefined;
  if (current && sameJumpEntry(current, entry)) {
    return state;
  }

  const base = state.index >= 0 ? state.entries.slice(0, state.index + 1) : [];
  base.push(entry);
  const overflow = Math.max(0, base.length - MAX_JUMP_ENTRIES);
  const entries = overflow > 0 ? base.slice(overflow) : base;
  return {
    entries,
    index: entries.length - 1,
  };
}

/**
 * Steps backward (`-1`) or forward (`1`) through the jump list without mutating entries.
 */
export function stepJump(
  state: JumpListState,
  direction: -1 | 1,
): { readonly state: JumpListState; readonly entry: JumpEntry | null } {
  if (state.entries.length === 0) {
    return { state, entry: null };
  }
  const nextIndex = state.index + direction;
  if (nextIndex < 0 || nextIndex >= state.entries.length) {
    return { state, entry: null };
  }
  return {
    state: { ...state, index: nextIndex },
    entry: state.entries[nextIndex]!,
  };
}

/**
 * Removes jump entries pointing to threads no longer present in `validThreadIds`,
 * keeping `index` pointing at the same surviving entry (or nearest earlier entry).
 */
export function pruneMissingThreads(
  state: JumpListState,
  validThreadIds: ReadonlySet<string>,
): JumpListState {
  if (state.entries.length === 0) return state;

  const entries: JumpEntry[] = [];
  let nextIndex = -1;

  for (let i = 0; i < state.entries.length; i++) {
    const entry = state.entries[i]!;
    if (!validThreadIds.has(entry.threadId)) continue;
    entries.push(entry);
    if (i <= state.index) {
      nextIndex = entries.length - 1;
    }
  }

  if (entries.length === 0) return INITIAL_JUMP_LIST;
  if (nextIndex < 0) nextIndex = 0;
  if (entries.length === state.entries.length && nextIndex === state.index) {
    return state;
  }
  return { entries, index: nextIndex };
}
