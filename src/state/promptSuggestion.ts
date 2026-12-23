import { useMemo, useSyncExternalStore } from "react";
import type {
  BackendAdapter,
  PromptSuggestion,
  ThreadProjection,
  ThreadShell,
  ThreadRunRecord,
} from "../protocol/types";
import { workspaceStore } from "./store";

function skipped(run: ThreadRunRecord) {
  return run.status === "rolled_back" || (run.status === "cancelled" && run.startedAt === null);
}

function ready(thread: ThreadShell, run?: ThreadRunRecord) {
  return (
    thread.status == null ||
    thread.status === "idle" ||
    thread.status === "completed" ||
    (run != null && thread.status === run.status && skipped(run))
  );
}

// Shell, detail and suggestions arrive on independent streams. Wait for a known
// completed run, including when the shell announces a newer run before detail.
export function suggestionRunId(thread: ThreadShell | null, projection?: ThreadProjection | null) {
  if (!thread || !projection || projection.thread.id !== thread.id) return null;
  if (
    thread.activeRunId ||
    projection.thread.activeRunId ||
    thread.pendingRuntimeRequest ||
    projection.thread.pendingRuntimeRequest ||
    projection.runtimeRequests?.some((r) => r.status === "pending")
  )
    return null;
  // The AppThread in an initial detail snapshot has no status or latestRunId.
  // The shell supplies those until live run events update the projection.
  const runs = projection.runs ?? [];
  let latest: ThreadRunRecord | undefined;
  let latestEnd: number | null = null;
  let shellRun: ThreadRunRecord | undefined;
  let detailRun: ThreadRunRecord | undefined;
  for (const run of runs) {
    if (run.id === thread.latestRunId) shellRun = run;
    if (run.id === projection.thread.latestRunId) detailRun = run;
    if (skipped(run)) continue;
    if (
      run.status === "queued" ||
      run.status === "preparing" ||
      run.status === "starting" ||
      run.status === "running" ||
      run.status === "waiting"
    )
      return null;
    // A reordered queue can finish in a different order than it was created.
    // Fall back to ordinal when completedAt is missing or invalid.
    const parsedEnd = run.completedAt ? Date.parse(run.completedAt) : NaN;
    const end = Number.isFinite(parsedEnd) ? parsedEnd : null;
    if (
      !latest ||
      (end !== null && latestEnd !== null
        ? end > latestEnd || (end === latestEnd && run.ordinal > latest.ordinal)
        : run.ordinal > latest.ordinal)
    ) {
      latest = run;
      latestEnd = end;
    }
  }
  if (latest?.status !== "completed") return null;
  if (thread.latestRunId && !shellRun) return null;
  if (projection.thread.latestRunId && !detailRun) return null;
  if (!ready(thread, shellRun) || !ready(projection.thread, detailRun)) return null;
  return latest.id;
}

// Remember dismissed and consumed runs across pane remounts, without persisting prompt text.
const dismissed = new Set<string>();
const listeners = new Set<() => void>();
function dismiss(key: string) {
  dismissed.add(key);
  for (const notify of listeners) notify();
}

export function suggestionStream(
  backend: Pick<BackendAdapter, "subscribePromptSuggestion"> | null,
  threadId: string,
) {
  // Keep the current and an incoming prediction separately so a late callback
  // for the previous run can't overwrite an early prediction for the new one.
  const candidates = new Map<string, PromptSuggestion>();
  return {
    subscribe(notify: () => void) {
      let active = true;
      listeners.add(notify);
      const unsubscribe = backend?.subscribePromptSuggestion?.(threadId, (next) => {
        if (!active) return;
        if (!next) candidates.clear();
        else {
          candidates.delete(next.runId);
          candidates.set(next.runId, next);
          if (candidates.size > 2) {
            const latest =
              workspaceStore.getState().projections[threadId]?.thread.latestRunId ??
              workspaceStore.getThreadById(threadId)?.latestRunId;
            for (const id of candidates.keys()) {
              if (id !== latest && id !== next.runId) {
                candidates.delete(id);
                break;
              }
            }
          }
        }
        notify();
      });
      return () => {
        active = false;
        listeners.delete(notify);
        unsubscribe?.();
        candidates.clear();
      };
    },
    get(runId: string | null) {
      return runId ? (candidates.get(runId) ?? null) : null;
    },
  };
}

export function usePromptSuggestion(
  backend: BackendAdapter | null,
  threadId: string,
  draftKey: string,
  runId: string | null,
) {
  const enabled = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().serverConfig?.promptSuggestionsEnabled === true,
  );
  const environment = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().serverConfig?.environmentId,
  );
  const stream = useMemo(
    () => suggestionStream(enabled ? backend : null, threadId),
    [enabled, backend, threadId, environment],
  );
  const key = JSON.stringify([environment ?? draftKey, threadId, runId]);
  const read = () => (dismissed.has(key) ? null : stream.get(runId));
  const suggestion = useSyncExternalStore(stream.subscribe, read);
  return {
    suggestion,
    dismiss: () => {
      if (enabled && runId) dismiss(key);
    },
    isCurrent: () => {
      const state = workspaceStore.getState();
      return (
        suggestion !== null &&
        read() === suggestion &&
        state.serverConfig?.promptSuggestionsEnabled === true &&
        workspaceStore.getBackend() === backend &&
        !state.activeModal &&
        runId === suggestionRunId(workspaceStore.getThreadById(threadId), state.projections[threadId])
      );
    },
  };
}
