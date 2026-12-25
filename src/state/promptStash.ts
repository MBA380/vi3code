export const PROMPT_STASH_STORAGE_KEY = "vi3code:prompt-stash:v1";
export const MAX_STASH_ENTRIES = 100;
export const MAX_STASH_ENTRY_ATTACHMENT_CHARS = 2_700_000;

export interface PromptStashAttachment {
  readonly id?: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes?: number;
  readonly dataUrl?: string;
  readonly kind?: string;
}

export interface PromptStashEntry {
  readonly id: string;
  readonly createdAt: string;
  readonly prompt: string;
  readonly attachments: readonly PromptStashAttachment[];
  readonly droppedImageNames: readonly string[];
}

export interface StashWriteResult {
  readonly ok: boolean;
  readonly entry?: PromptStashEntry;
  readonly error?: string;
}

export interface PartitionedAttachments {
  readonly kept: PromptStashAttachment[];
  readonly droppedImageNames: string[];
}

let entrySeq = 0;

function generateId(): string {
  entrySeq += 1;
  return `stash-${Date.now().toString(36)}-${entrySeq.toString(36)}`;
}

function isValidEntry(value: unknown): value is PromptStashEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<PromptStashEntry>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.createdAt === "string" &&
    typeof candidate.prompt === "string" &&
    Array.isArray(candidate.attachments) &&
    Array.isArray(candidate.droppedImageNames)
  );
}

function latestEntries(): PromptStashEntry[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(PROMPT_STASH_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidEntry);
  } catch {
    return [];
  }
}

let cachedEntries: PromptStashEntry[] = latestEntries();
const listeners = new Set<() => void>();
let storageListenerAttached = false;

function emit(): void {
  for (const listener of listeners) listener();
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== PROMPT_STASH_STORAGE_KEY && event.key !== null) return;
  cachedEntries = latestEntries();
  emit();
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") return;
  window.addEventListener("storage", handleStorageEvent);
  storageListenerAttached = true;
}

export function detachPromptStashStorageListener(): void {
  if (!storageListenerAttached || typeof window === "undefined") return;
  window.removeEventListener("storage", handleStorageEvent);
  storageListenerAttached = false;
}

function writeEntries(entries: PromptStashEntry[]): { ok: boolean; error?: string } {
  try {
    if (typeof localStorage === "undefined") {
      return { ok: false, error: "Storage is unavailable." };
    }
    localStorage.setItem(PROMPT_STASH_STORAGE_KEY, JSON.stringify(entries));
    cachedEntries = entries;
    emit();
    return { ok: true };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : String(err);
    const isQuota =
      (err && typeof err === "object" && (err as { name?: string }).name === "QuotaExceededError") ||
      /quota/i.test(message);
    return {
      ok: false,
      error: isQuota
        ? "Storage quota exceeded. Draft was not cleared."
        : `Failed to save stash: ${message}`,
    };
  }
}

export function partitionStashAttachments(
  attachments: readonly PromptStashAttachment[],
  maxChars: number = MAX_STASH_ENTRY_ATTACHMENT_CHARS,
): PartitionedAttachments {
  const kept: PromptStashAttachment[] = [];
  const droppedImageNames: string[] = [];
  let usedChars = 0;

  for (const attachment of attachments) {
    const dataChars = attachment.dataUrl?.length ?? 0;
    if (dataChars > 0 && usedChars + dataChars > maxChars) {
      droppedImageNames.push(attachment.name);
      continue;
    }
    usedChars += dataChars;
    kept.push(attachment);
  }

  return { kept, droppedImageNames };
}

export function mergePromptWithStash(existingDraft: string, stashedPrompt: string): string {
  const existing = existingDraft;
  const stashed = stashedPrompt;
  if (!existing.trim()) return stashed;
  if (!stashed.trim()) return existing;
  return `${existing}\n\n${stashed}`;
}

export function getStashEntries(): readonly PromptStashEntry[] {
  return cachedEntries;
}

export function reloadPromptStash(): readonly PromptStashEntry[] {
  cachedEntries = latestEntries();
  emit();
  return cachedEntries;
}

export function subscribePromptStash(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Persists a draft prompt durably BEFORE callers clear the composer.
 * Never silently evicts existing entries when full and preserves composer on `QuotaExceededError`.
 */
export function stashEntry(input: {
  readonly prompt: string;
  readonly attachments?: readonly PromptStashAttachment[];
  readonly id?: string;
  readonly createdAt?: string;
}): StashWriteResult {
  const current = latestEntries();
  if (current.length >= MAX_STASH_ENTRIES) {
    return {
      ok: false,
      error: `Prompt stash is full (${MAX_STASH_ENTRIES} entries). Pop or delete an entry first.`,
    };
  }

  const { kept, droppedImageNames } = partitionStashAttachments(input.attachments ?? []);
  const entry: PromptStashEntry = {
    id: input.id ?? generateId(),
    createdAt: input.createdAt ?? new Date().toISOString(),
    prompt: input.prompt,
    attachments: kept,
    droppedImageNames,
  };

  const next = [entry, ...current];
  const res = writeEntries(next);
  if (!res.ok) {
    return { ok: false, error: res.error };
  }
  return { ok: true, entry };
}

export function popStashEntry(id?: string): PromptStashEntry | null {
  const current = latestEntries();
  if (current.length === 0) return null;
  const idx = id ? current.findIndex((item) => item.id === id) : 0;
  if (idx < 0) return null;
  const entry = current[idx]!;
  const next = current.slice();
  next.splice(idx, 1);
  const res = writeEntries(next);
  if (!res.ok) return null;
  return entry;
}

export function removeStashEntry(id: string): boolean {
  const current = latestEntries();
  const next = current.filter((item) => item.id !== id);
  if (next.length === current.length) return false;
  return writeEntries(next).ok;
}

export function clearPromptStash(): boolean {
  return writeEntries([]).ok;
}
