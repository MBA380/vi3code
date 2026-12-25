export type ReviewCommentSide = "old" | "new";

export const MAX_REVIEW_COMMENT_TEXT_CHARS = 16_000;
export const MAX_REVIEW_COMMENT_DIFF_CHARS = 32_000;

export interface DraftReviewComment {
  readonly id: string;
  readonly threadId: string;
  readonly filePath: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly side?: ReviewCommentSide;
  readonly body: string;
  readonly diffSnippet: string;
  readonly fenceLanguage?: string;
  readonly createdAt: string;
}

export interface AddReviewCommentInput {
  readonly id?: string;
  readonly threadId: string;
  readonly filePath: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly side?: ReviewCommentSide;
  readonly body: string;
  readonly diffSnippet: string;
  readonly fenceLanguage?: string;
  readonly createdAt?: string;
}

export interface UpdateReviewCommentPatch {
  readonly startLine?: number;
  readonly endLine?: number;
  readonly side?: ReviewCommentSide;
  readonly body?: string;
  readonly diffSnippet?: string;
  readonly fenceLanguage?: string;
}

/**
 * Upstream `ReviewCommentContextRecord` wire shape (`composerContext.ts`).
 * Optional keys (`fenceLanguage`) are omitted when absent rather than set to `undefined`.
 */
export interface ReviewCommentContextRecord {
  readonly version: 1;
  readonly contextId: string;
  readonly kind: "review-comment";
  readonly label: string;
  readonly sectionId: string;
  readonly sectionTitle: string;
  readonly filePath: string;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly rangeLabel: string;
  readonly text: string;
  readonly diff: string;
  readonly fenceLanguage?: string;
}

export interface ReviewCommentContextPayload {
  readonly version: 1;
  readonly records: readonly ReviewCommentContextRecord[];
}

const EMPTY_COMMENTS: readonly DraftReviewComment[] = Object.freeze([]);

const commentsByThread = new Map<string, readonly DraftReviewComment[]>();
const listeners = new Set<() => void>();
let commentSeq = 0;

function emit(): void {
  for (const listener of listeners) listener();
}

function generateId(): string {
  commentSeq += 1;
  return `rc-${Date.now().toString(36)}-${commentSeq.toString(36)}`;
}

function basename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function formatRangeLabel(startLine: number, endLine: number, side?: ReviewCommentSide): string {
  const start = Math.min(startLine, endLine);
  const end = Math.max(startLine, endLine);
  const base = start === end ? `L${start}` : `L${start}-${end}`;
  return side === "old" ? `${base} (old)` : base;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getComments(threadId: string): readonly DraftReviewComment[] {
  return commentsByThread.get(threadId) ?? EMPTY_COMMENTS;
}

export function addComment(input: AddReviewCommentInput): DraftReviewComment {
  const fence = input.fenceLanguage?.trim();
  const comment: DraftReviewComment = {
    id: input.id ?? generateId(),
    threadId: input.threadId,
    filePath: input.filePath,
    startLine: Math.min(input.startLine, input.endLine),
    endLine: Math.max(input.startLine, input.endLine),
    ...(input.side !== undefined ? { side: input.side } : {}),
    body: input.body,
    diffSnippet: input.diffSnippet,
    ...(fence ? { fenceLanguage: fence } : {}),
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
  const existing = commentsByThread.get(input.threadId) ?? EMPTY_COMMENTS;
  commentsByThread.set(input.threadId, [...existing, comment]);
  emit();
  return comment;
}

export function updateComment(
  threadId: string,
  id: string,
  patch: UpdateReviewCommentPatch,
): DraftReviewComment | null {
  const existing = commentsByThread.get(threadId);
  if (!existing) return null;
  const idx = existing.findIndex((item) => item.id === id);
  if (idx < 0) return null;
  const current = existing[idx]!;
  const rawStart = patch.startLine ?? current.startLine;
  const rawEnd = patch.endLine ?? current.endLine;
  const nextSide = patch.side !== undefined ? patch.side : current.side;
  const nextFenceRaw = patch.fenceLanguage !== undefined ? patch.fenceLanguage : current.fenceLanguage;
  const nextFence = nextFenceRaw?.trim();

  const updated: DraftReviewComment = {
    id: current.id,
    threadId: current.threadId,
    filePath: current.filePath,
    startLine: Math.min(rawStart, rawEnd),
    endLine: Math.max(rawStart, rawEnd),
    ...(nextSide !== undefined ? { side: nextSide } : {}),
    body: patch.body ?? current.body,
    diffSnippet: patch.diffSnippet ?? current.diffSnippet,
    ...(nextFence ? { fenceLanguage: nextFence } : {}),
    createdAt: current.createdAt,
  };
  const next = existing.slice();
  next[idx] = updated;
  commentsByThread.set(threadId, next);
  emit();
  return updated;
}

export function removeComment(threadId: string, id: string): boolean {
  const existing = commentsByThread.get(threadId);
  if (!existing) return false;
  const next = existing.filter((item) => item.id !== id);
  if (next.length === existing.length) return false;
  if (next.length === 0) commentsByThread.delete(threadId);
  else commentsByThread.set(threadId, next);
  emit();
  return true;
}

export function clearComments(threadId: string): void {
  if (!commentsByThread.has(threadId)) return;
  commentsByThread.delete(threadId);
  emit();
}

export function clearAllComments(): void {
  if (commentsByThread.size === 0) return;
  commentsByThread.clear();
  emit();
}

export function buildReviewCommentRecords(
  comments: readonly DraftReviewComment[],
): ReviewCommentContextRecord[] {
  return comments.map((comment) => {
    const startIndex = Math.min(comment.startLine, comment.endLine);
    const endIndex = Math.max(comment.startLine, comment.endLine);
    const rangeLabel = formatRangeLabel(startIndex, endIndex, comment.side);
    const fence = comment.fenceLanguage?.trim();
    const record: ReviewCommentContextRecord = {
      version: 1,
      contextId: comment.id,
      kind: "review-comment",
      label: `${basename(comment.filePath)}:${rangeLabel}`,
      sectionId: `file:${comment.filePath}`,
      sectionTitle: comment.filePath,
      filePath: comment.filePath,
      startIndex,
      endIndex,
      rangeLabel,
      text: comment.body.slice(0, MAX_REVIEW_COMMENT_TEXT_CHARS),
      diff: comment.diffSnippet.slice(0, MAX_REVIEW_COMMENT_DIFF_CHARS),
      ...(fence ? { fenceLanguage: fence } : {}),
    };
    return record;
  });
}

export function buildReviewCommentContext(
  comments: readonly DraftReviewComment[],
): ReviewCommentContextPayload | undefined {
  if (comments.length === 0) return undefined;
  return {
    version: 1,
    records: buildReviewCommentRecords(comments),
  };
}
