/**
 * Scans forward from `currentThreadId + 1` with wrap-around to find the next eligible row.
 * Never returns `currentThreadId` itself; returns `null` when no other row is eligible (inbox zero).
 */
export function planForwardNavigation<T extends { readonly id: string }>(
  rows: readonly T[],
  currentThreadId: string | null,
  isEligible: (row: T) => boolean,
): T | null {
  if (rows.length === 0) return null;

  const currentIndex =
    currentThreadId !== null ? rows.findIndex((row) => row.id === currentThreadId) : -1;

  if (currentIndex < 0) {
    for (const row of rows) {
      if (isEligible(row)) return row;
    }
    return null;
  }

  for (let offset = 1; offset < rows.length; offset++) {
    const candidate = rows[(currentIndex + offset) % rows.length]!;
    if (candidate.id !== currentThreadId && isEligible(candidate)) {
      return candidate;
    }
  }

  return null;
}

const settlingThreadIds = new Set<string>();

export function isThreadSettling(threadId: string): boolean {
  return settlingThreadIds.has(threadId);
}

/**
 * Acquires the in-flight settling guard for `threadId`.
 * Returns `false` if a settle request is already in flight for that thread.
 */
export function beginSettling(threadId: string): boolean {
  if (settlingThreadIds.has(threadId)) return false;
  settlingThreadIds.add(threadId);
  return true;
}

export function endSettling(threadId: string): void {
  settlingThreadIds.delete(threadId);
}

export function clearSettlingGuard(): void {
  settlingThreadIds.clear();
}

/**
 * Runs an async settle operation guarded against duplicate concurrent calls for the same thread.
 */
export async function withSettlingGuard<R>(
  threadId: string,
  operation: () => Promise<R>,
): Promise<{ readonly skipped: true } | { readonly skipped: false; readonly result: R }> {
  if (!beginSettling(threadId)) {
    return { skipped: true };
  }
  try {
    const result = await operation();
    return { skipped: false, result };
  } finally {
    endSettling(threadId);
  }
}

export type SettleAndAdvanceHandler = (threadId: string) => Promise<void> | void;

let registeredHandler: SettleAndAdvanceHandler | null = null;

export function registerSettleAndAdvanceHandler(handler: SettleAndAdvanceHandler | null): void {
  registeredHandler = handler;
}

export function getSettleAndAdvanceHandler(): SettleAndAdvanceHandler | null {
  return registeredHandler;
}
