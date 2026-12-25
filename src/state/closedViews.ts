import type { InspectorTab } from "../vim/types";

export const CLOSED_VIEWS_STORAGE_KEY = "vi3code:closed-views:v1";
export const MAX_CLOSED_VIEWS = 20;

export type ClosedView =
  | { readonly kind: "split-thread"; readonly threadId: string }
  | {
      readonly kind: "inspector-tab";
      readonly tab: InspectorTab;
      readonly threadId?: string;
      readonly filePath?: string;
      readonly url?: string;
    };

export interface ClosedViewRecord {
  readonly id: string;
  readonly view: ClosedView;
  readonly closedAt: string;
}

export interface ReopenPlan {
  readonly record: ClosedViewRecord | null;
  readonly droppedIds: readonly string[];
}

const VALID_TABS = new Set<InspectorTab>(["diff", "files", "browser", "terminal"]);

let seq = 0;

function generateId(): string {
  seq += 1;
  return `cv-${Date.now().toString(36)}-${seq.toString(36)}`;
}

function isValidView(value: unknown): value is ClosedView {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (v.kind === "split-thread") {
    return typeof v.threadId === "string" && v.threadId.length > 0;
  }
  if (v.kind === "inspector-tab") {
    if (typeof v.tab !== "string" || !VALID_TABS.has(v.tab as InspectorTab)) return false;
    if (v.threadId !== undefined && typeof v.threadId !== "string") return false;
    if (v.filePath !== undefined && typeof v.filePath !== "string") return false;
    if (v.url !== undefined && typeof v.url !== "string") return false;
    return true;
  }
  return false;
}

function isValidRecord(value: unknown): value is ClosedViewRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const r = value as Partial<ClosedViewRecord>;
  return typeof r.id === "string" && typeof r.closedAt === "string" && isValidView(r.view);
}

function loadRecords(): ClosedViewRecord[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(CLOSED_VIEWS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidRecord).slice(-MAX_CLOSED_VIEWS);
  } catch {
    return [];
  }
}

function saveRecords(next: ClosedViewRecord[]): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(CLOSED_VIEWS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Keep in-memory state if storage is unavailable.
  }
}

let records: ClosedViewRecord[] = loadRecords();
const listeners = new Set<() => void>();

function update(next: ClosedViewRecord[]): void {
  records = next;
  saveRecords(next);
  for (const listener of listeners) listener();
}

export function sameClosedViewTarget(a: ClosedView, b: ClosedView): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "split-thread" && b.kind === "split-thread") {
    return a.threadId === b.threadId;
  }
  if (a.kind === "inspector-tab" && b.kind === "inspector-tab") {
    return (
      a.tab === b.tab &&
      a.threadId === b.threadId &&
      a.filePath === b.filePath &&
      a.url === b.url
    );
  }
  return false;
}

export function getClosedViews(): readonly ClosedViewRecord[] {
  return records;
}

export function reloadClosedViews(): readonly ClosedViewRecord[] {
  records = loadRecords();
  for (const listener of listeners) listener();
  return records;
}

export function subscribeClosedViews(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Remembers a closed view at the top of the LIFO stack (end of array).
 * Deduplicates matching targets and enforces `MAX_CLOSED_VIEWS` (20).
 */
export function rememberClosedView(
  view: ClosedView,
  options?: { readonly id?: string; readonly closedAt?: string },
): ClosedViewRecord {
  const record: ClosedViewRecord = {
    id: options?.id ?? generateId(),
    view,
    closedAt: options?.closedAt ?? new Date().toISOString(),
  };
  const deduped = records.filter((existing) => !sameClosedViewTarget(existing.view, view));
  const next = [...deduped, record].slice(-MAX_CLOSED_VIEWS);
  update(next);
  return record;
}

/**
 * Plans the next LIFO view to reopen, returning any newer entries that are already open
 * so the caller can drop them cleanly.
 */
export function planNextReopen(
  isAlreadyOpen: (view: ClosedView) => boolean,
  source: readonly ClosedViewRecord[] = records,
): ReopenPlan {
  const droppedIds: string[] = [];
  for (let i = source.length - 1; i >= 0; i--) {
    const candidate = source[i]!;
    if (isAlreadyOpen(candidate.view)) {
      droppedIds.push(candidate.id);
      continue;
    }
    return { record: candidate, droppedIds };
  }
  return { record: null, droppedIds };
}

export function removeClosedView(id: string): boolean {
  const next = records.filter((item) => item.id !== id);
  if (next.length === records.length) return false;
  update(next);
  return true;
}

/**
 * Moves an entry to the oldest end of the stack so subsequent reopens try other views first.
 */
export function deferClosedView(id: string): boolean {
  const idx = records.findIndex((item) => item.id === id);
  if (idx < 0) return false;
  const entry = records[idx]!;
  const rest = records.slice();
  rest.splice(idx, 1);
  update([entry, ...rest]);
  return true;
}

export function clearClosedViews(): void {
  if (records.length === 0) {
    saveRecords([]);
    return;
  }
  update([]);
}
