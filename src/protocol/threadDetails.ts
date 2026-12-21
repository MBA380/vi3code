import type { ThreadShell, ThreadProjection, VcsStatusInfo, ThreadLinkedPullRequest } from "./types";

export interface ContextUsage {
  usedTokens: number;
  maxTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  autoCompactThreshold?: number;
}
export interface ProviderContext {
  id: string;
  providerInstanceId: string;
  lastRunOrdinal?: number | null;
  contextUsage?: ContextUsage | null;
}
export function parseContext(raw: unknown): ProviderContext[] {
  if (!raw || typeof raw !== "object") return [];
  const { id, providerInstanceId, lastRunOrdinal, contextUsage } = raw as ProviderContext;
  if (!id || !providerInstanceId) return [];
  return [
    {
      id,
      providerInstanceId,
      lastRunOrdinal,
      contextUsage: typeof contextUsage?.usedTokens === "number" ? contextUsage : null,
    },
  ];
}

export function currentContext(thread: ThreadShell, projection: ThreadProjection | null) {
  const id = projection?.thread.activeProviderThreadId ?? thread.activeProviderThreadId;
  const provider = thread.modelSelection?.instanceId ?? thread.providerInstanceId;
  const all = projection?.providerContexts ?? [];
  const selected = id
    ? all.find((row) => row.id === id)
    : all
        .filter((row) => (!provider || row.providerInstanceId === provider) && row.lastRunOrdinal != null)
        .sort((a, b) => (b.lastRunOrdinal ?? 0) - (a.lastRunOrdinal ?? 0))[0];
  return selected?.contextUsage;
}

export interface HostResources {
  cpuUtilization: number | null;
  cpuCount: number;
  availableMemoryBytes: number;
  totalMemoryBytes: number;
  diskFreeBytes?: number | null;
  diskTotalBytes?: number | null;
  disks?: Array<{ freeBytes: number; totalBytes: number; mount: string; isT3Storage?: boolean }>;
}
export interface ThreadServer {
  url: string;
  port: number;
  pid: number | null;
  processName?: string | null;
  terminal?: { threadId: string } | null;
  agent?: { threadId: string } | null;
}
export interface Automation {
  id: string;
  threadId: string | null;
  title: string;
  enabled: boolean;
  nextRunAt?: string | null;
  lastRunStatus?: string;
  schedule?: { type: string };
  blockedByPolicy?: string;
}
export interface Repository {
  name: string;
  path: string;
}
export interface DetailsBackend {
  getHostResources?(): Promise<HostResources>;
  subscribeServers?(fn: (servers: ThreadServer[]) => void): () => void;
  stopServer?(pid: number, port: number): Promise<void>;
  subscribeAutomations?(fn: (tasks: Automation[]) => void): () => void;
  changeAutomation?(id: string, action: "run" | "resume" | "pause"): Promise<void>;
  getRepositories?(projectId: string, worktreePath?: string | null): Promise<Repository[]>;
  subscribeVcs?(cwd: string, fn: (status: VcsStatusInfo) => void, includeRemote?: boolean): () => void;
}

export interface VcsEvent {
  local?: {
    isRepo: boolean;
    refName?: string | null;
    hasWorkingTreeChanges?: boolean;
    workingTree?: {
      files?: unknown[];
      fileCount?: number;
      insertions?: number;
      deletions?: number;
      rootPath?: string;
    };
  };
  remote?: { aheadCount: number; behindCount: number; pr?: ThreadLinkedPullRequest | null } | null;
}
export function statusFromEvent({ local, remote }: VcsEvent): VcsStatusInfo | undefined {
  if (!local) return;
  const wt = local.workingTree;
  const count = wt?.fileCount ?? wt?.files?.length ?? 0;
  return {
    isRepo: local.isRepo,
    branch: local.refName ?? null,
    ahead: remote?.aheadCount ?? 0,
    behind: remote?.behindCount ?? 0,
    hasWorkingTreeChanges: local.hasWorkingTreeChanges ?? count > 0,
    changedFilesCount: count,
    insertions: wt?.insertions,
    deletions: wt?.deletions,
    rootPath: wt?.rootPath,
    pr: remote?.pr,
  };
}
