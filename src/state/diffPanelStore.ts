export type DiffScope = "working-tree" | "branch" | "full-thread" | "turn";
export type DiffViewMode = "unified" | "split";

export interface TurnSelection {
  readonly from: number;
  readonly to: number;
}

export interface DiffPanelState {
  readonly scopeByThread: Readonly<Record<string, DiffScope>>;
  readonly turnSelectionByThread: Readonly<Record<string, TurnSelection>>;
  readonly viewMode: DiffViewMode;
  readonly hideTestFiles: boolean;
  readonly ignoreWhitespace: boolean;
}

export const DIFF_PANEL_STORAGE_KEY = "vi3code:diff-panel-state:v1";

export const DEFAULT_DIFF_PANEL_STATE: DiffPanelState = {
  scopeByThread: {},
  turnSelectionByThread: {},
  viewMode: "unified",
  hideTestFiles: false,
  ignoreWhitespace: false,
};

const VALID_SCOPES = new Set<DiffScope>(["working-tree", "branch", "full-thread", "turn"]);

function sanitizeScopeMap(value: unknown): Record<string, DiffScope> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, DiffScope> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "string" && VALID_SCOPES.has(entry as DiffScope)) {
      result[key] = entry as DiffScope;
    }
  }
  return result;
}

function sanitizeTurnSelections(value: unknown): Record<string, TurnSelection> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, TurnSelection> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (
      entry &&
      typeof entry === "object" &&
      typeof (entry as { from?: unknown }).from === "number" &&
      typeof (entry as { to?: unknown }).to === "number"
    ) {
      const from = Math.max(0, Math.floor((entry as { from: number }).from));
      const to = Math.max(from, Math.floor((entry as { to: number }).to));
      result[key] = { from, to };
    }
  }
  return result;
}

function loadFromStorage(): DiffPanelState {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_DIFF_PANEL_STATE;
    const raw = localStorage.getItem(DIFF_PANEL_STORAGE_KEY);
    if (!raw) return DEFAULT_DIFF_PANEL_STATE;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_DIFF_PANEL_STATE;
    }
    return {
      scopeByThread: sanitizeScopeMap(parsed.scopeByThread),
      turnSelectionByThread: sanitizeTurnSelections(parsed.turnSelectionByThread),
      viewMode: parsed.viewMode === "split" ? "split" : "unified",
      hideTestFiles: parsed.hideTestFiles === true,
      ignoreWhitespace: parsed.ignoreWhitespace === true,
    };
  } catch {
    return DEFAULT_DIFF_PANEL_STATE;
  }
}

function persist(next: DiffPanelState): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(DIFF_PANEL_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage errors and keep in-memory state.
  }
}

let state: DiffPanelState = loadFromStorage();
const listeners = new Set<() => void>();

function update(next: DiffPanelState): void {
  if (next === state) return;
  state = next;
  persist(next);
  for (const listener of listeners) listener();
}

export function getDiffPanelState(): DiffPanelState {
  return state;
}

export function subscribeDiffPanelState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function reloadDiffPanelState(): DiffPanelState {
  state = loadFromStorage();
  for (const listener of listeners) listener();
  return state;
}

export function getThreadDiffScope(
  threadId: string,
  fallback: DiffScope = "working-tree",
): DiffScope {
  return state.scopeByThread[threadId] ?? fallback;
}

export function setThreadDiffScope(threadId: string, scope: DiffScope): void {
  if (state.scopeByThread[threadId] === scope) return;
  update({
    ...state,
    scopeByThread: { ...state.scopeByThread, [threadId]: scope },
  });
}

export function getTurnSelection(threadId: string): TurnSelection | null {
  return state.turnSelectionByThread[threadId] ?? null;
}

export function setTurnSelection(threadId: string, selection: TurnSelection): void {
  const from = Math.max(0, Math.floor(selection.from));
  const to = Math.max(from, Math.floor(selection.to));
  const prev = state.turnSelectionByThread[threadId];
  if (prev && prev.from === from && prev.to === to) return;
  update({
    ...state,
    turnSelectionByThread: { ...state.turnSelectionByThread, [threadId]: { from, to } },
  });
}

export function reconcileTurnSelection(threadId: string, totalTurns: number): TurnSelection | null {
  const current = state.turnSelectionByThread[threadId];
  if (!current) return null;
  if (totalTurns <= 0) {
    const nextTurns = { ...state.turnSelectionByThread };
    delete nextTurns[threadId];
    update({ ...state, turnSelectionByThread: nextTurns });
    return null;
  }
  const maxTurn = totalTurns;
  const from = Math.min(Math.max(0, current.from), maxTurn - 1);
  const to = Math.min(Math.max(from + 1, current.to), maxTurn);
  if (from === current.from && to === current.to) return current;
  const next = { from, to };
  update({
    ...state,
    turnSelectionByThread: { ...state.turnSelectionByThread, [threadId]: next },
  });
  return next;
}

export function removeDiffPanelThread(threadId: string): void {
  const hasScope = threadId in state.scopeByThread;
  const hasTurn = threadId in state.turnSelectionByThread;
  if (!hasScope && !hasTurn) return;
  const scopeByThread = { ...state.scopeByThread };
  const turnSelectionByThread = { ...state.turnSelectionByThread };
  delete scopeByThread[threadId];
  delete turnSelectionByThread[threadId];
  update({ ...state, scopeByThread, turnSelectionByThread });
}

export function setDiffViewMode(viewMode: DiffViewMode): void {
  if (state.viewMode === viewMode) return;
  update({ ...state, viewMode });
}

export function toggleDiffViewMode(): DiffViewMode {
  const next: DiffViewMode = state.viewMode === "unified" ? "split" : "unified";
  update({ ...state, viewMode: next });
  return next;
}

export function setHideTestFiles(hideTestFiles: boolean): void {
  if (state.hideTestFiles === hideTestFiles) return;
  update({ ...state, hideTestFiles });
}

export function toggleHideTestFiles(): boolean {
  const next = !state.hideTestFiles;
  update({ ...state, hideTestFiles: next });
  return next;
}

export function setIgnoreWhitespace(ignoreWhitespace: boolean): void {
  if (state.ignoreWhitespace === ignoreWhitespace) return;
  update({ ...state, ignoreWhitespace });
}

export function toggleIgnoreWhitespace(): boolean {
  const next = !state.ignoreWhitespace;
  update({ ...state, ignoreWhitespace: next });
  return next;
}

const TEST_DIR_PATTERN = /(?:^|\/)__tests__\//i;
const TEST_FILE_PATTERN = /\.(?:test|spec)\.[^/]+$/i;
// Upstream d34c4f9d: Android test manifests live at `src/<x>Test/AndroidManifest.xml` (and `src/test/AndroidManifest.xml`).
const ANDROID_TEST_MANIFEST_PATTERN = /(?:^|\/)src\/(?:test|[^/]+Test)\/AndroidManifest\.xml$/;

/**
 * Identifies test files across JS/TS/general projects plus upstream `src/<x>Test/AndroidManifest.xml`.
 */
export function isTestFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").replace(/^(?:\.\/|[ab]\/)/, "");
  if (!normalized) return false;
  return (
    TEST_DIR_PATTERN.test(normalized) ||
    TEST_FILE_PATTERN.test(normalized) ||
    ANDROID_TEST_MANIFEST_PATTERN.test(normalized)
  );
}
