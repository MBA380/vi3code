import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowDownToLine,
  ChevronRight,
  ExternalLink,
  Files,
  FolderGit2,
  GitCommitHorizontal,
  Globe,
  Pause,
  Play,
  Power,
  Settings2,
  Square,
} from "lucide-react";
import { workspaceStore } from "../state/store";
import { useDevicePreferences } from "../state/preferences";
import type {
  GitStackedAction,
  GitStackedActionOptions,
  ThreadShell,
  VcsStatusInfo,
} from "../protocol/types";
import type {
  Automation,
  ContextUsage,
  HostResources,
  Repository,
  ThreadServer,
} from "../protocol/threadDetails";
import { usageMetrics, resetLabel } from "../protocol/usage";

import type { Detail } from "../state/threadDetails";

function useConnectedBackend() {
  return useSyncExternalStore(workspaceStore.subscribe, () =>
    workspaceStore.getState().connection.status === "connected" ? workspaceStore.getBackend() : null,
  );
}

const report = (err: unknown) =>
  workspaceStore.pushToast(err instanceof Error ? err.message : String(err), "error");
const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
function percent(n: number) {
  return Math.round(Math.max(0, Math.min(100, n)));
}

function Meter({
  name,
  value,
  fill,
  tick,
  title,
  warn = false,
}: {
  name: string;
  value: string;
  fill?: number | null;
  tick?: number | null;
  title?: string;
  warn?: boolean;
}) {
  const color =
    warn && fill != null && fill >= 90
      ? "var(--red)"
      : warn && fill != null && fill >= 80
        ? "var(--amber)"
        : undefined;
  return (
    <span className="vi-meter" title={title}>
      <span>{name}</span>
      <span className="vi-track">
        {fill != null && <span style={{ width: percent(fill) + "%", backgroundColor: color }} />}
        {tick != null && <i style={{ left: percent(tick) + "%" }} />}
      </span>
      <span style={{ color }}>{value}</span>
    </span>
  );
}

export function ContextMeter({ usage }: { usage?: ContextUsage | null }) {
  if (!usage) return null;
  const { usedTokens: used, maxTokens: max, autoCompactThreshold: threshold } = usage;
  const fill = max ? (100 * used) / max : null;
  const tick = max && threshold && threshold < max ? (100 * threshold) / max : null;
  const title = [
    (used ?? 0).toLocaleString() + " tokens used" + (fill != null ? " (" + percent(fill) + "%)" : ""),
    tick && "Auto-compact at " + threshold!.toLocaleString(),
    usage.inputTokens != null && "Input " + usage.inputTokens,
    usage.cachedInputTokens != null && "Cached " + usage.cachedInputTokens,
    usage.outputTokens != null && "Output " + usage.outputTokens,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <Meter
      name="Context"
      fill={fill}
      tick={tick}
      value={short.format(used) + (max ? " / " + short.format(max) : "")}
      title={title}
      warn
    />
  );
}

export function UsageMeters({ thread }: { thread: ThreadShell }) {
  const providers = useSyncExternalStore(workspaceStore.subscribe, () => {
    const state = workspaceStore.getState();
    return state.liveUsage ?? state.serverConfig?.usageProviders;
  });
  const used = !!useDevicePreferences().usageLimitsShowUsed;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) setNow(Date.now());
    }, 30000);
    return () => clearInterval(t);
  }, []);
  const id =
    thread.modelSelection?.instanceId ?? thread.providerInstanceId ?? thread.modelSelection?.provider;
  const provider = providers?.find((p) => p.instanceId === id) ?? providers?.find((p) => p.driver === id);
  if (!provider) return null;
  const windows = (Array.isArray(provider.windows) ? provider.windows : []).filter(
    (w) => !w.modelIds?.length || w.modelIds.includes(thread.modelSelection?.model ?? ""),
  );
  if (!windows.length) return null;
  return (
    <button
      className="vi-limits"
      title="View full usage (Space ⇧U)"
      onClick={() => workspaceStore.setActiveModal("usage-report")}
    >
      <span className="vi-detail-title">
        {provider.label}
        <span>{used ? "Used" : "Left"}</span>
      </span>
      {windows.map((w) => {
        const { percent: amount, pace, leftMs } = usageMetrics(w, now, used);
        const title = [
          w.label,
          pace !== null && "Even pace " + pace + "%",
          leftMs !== null && "Resets in " + resetLabel(leftMs),
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <Meter
            key={w.id}
            name={w.label === "Session" ? "5h" : w.label}
            fill={amount}
            tick={pace}
            title={title}
            value={amount + "%"}
          />
        );
      })}
    </button>
  );
}

export function MachineLoad() {
  const backend = useConnectedBackend();
  const [sample, setSample] = useState<HostResources>();
  useEffect(() => {
    setSample(undefined);
    if (!backend?.getHostResources) return;
    let disposed = false,
      pending = false;
    const read = async () => {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const next = await backend.getHostResources!();
        if (!disposed) setSample(next);
      } catch {
        if (!disposed) setSample(undefined);
      } finally {
        pending = false;
      }
    };
    void read();
    const timer = setInterval(read, 5000);
    document.addEventListener("visibilitychange", read);
    return () => {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [backend]);
  if (!sample) return null;
  const { totalMemoryBytes, availableMemoryBytes, cpuUtilization } = sample;
  const disks = sample.disks ?? [];
  const primary = disks.find((d) => d.isT3Storage);
  const [diskTotal, diskFree] =
    sample.diskTotalBytes != null && sample.diskFreeBytes != null
      ? [sample.diskTotalBytes, sample.diskFreeBytes]
      : primary
        ? [primary.totalBytes, primary.freeBytes]
        : [
            disks.reduce((sum, d) => sum + d.totalBytes, 0),
            disks.reduce((sum, d) => sum + d.freeBytes, 0),
          ];
  const capacity = (name: string, total: number, free: number) => {
    const amount = total > 0 ? percent((100 * (total - free)) / total) : null;
    const gb = (n: number) => (n / 1024 ** 3).toFixed(1) + " GiB";
    return (
      <Meter
        name={name}
        fill={amount}
        title={
          amount === null
            ? undefined
            : gb(total - free) + " of " + gb(total) + " used · " + gb(free) + " free"
        }
        value={amount === null ? "—" : amount + "%"}
        warn
      />
    );
  };
  return (
    <div aria-label="Machine load">
      <Meter
        name="CPU"
        fill={cpuUtilization === null ? null : cpuUtilization * 100}
        value={cpuUtilization === null ? "—" : percent(cpuUtilization * 100) + "%"}
        title={sample.cpuCount + " logical CPUs"}
        warn
      />
      {capacity("Memory", totalMemoryBytes, availableMemoryBytes)}
      {capacity("Disk", diskTotal, diskFree)}
    </div>
  );
}

export function useGitStatus(cwd: string, enabled: boolean, includeRemote = false) {
  const backend = useConnectedBackend();
  const [status, setStatus] = useState<VcsStatusInfo>();
  useEffect(() => {
    setStatus(undefined);
    if (!backend || !enabled || !cwd) return;
    if (backend.subscribeVcs) return backend.subscribeVcs(cwd, setStatus, includeRemote);
    let active = true;
    void backend
      .getVcsStatus(cwd)
      .then((s) => {
        if (active) setStatus(s);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [backend, cwd, enabled, includeRemote]);
  return status;
}
export function Changes({ status }: { status: VcsStatusInfo }) {
  return (
    <button
      className="vi-detail-row"
      onClick={() => workspaceStore.setInspectorTab("diff")}
      title="Review changes (gd)"
    >
      <Files size={14} />
      <span className="truncate grow">
        {status.changedFilesCount
          ? status.changedFilesCount + " file" + (status.changedFilesCount === 1 ? "" : "s")
          : status.hasWorkingTreeChanges
            ? "Changes"
            : "Clean checkout"}
      </span>
      {status.hasWorkingTreeChanges && status.insertions != null && (
        <span className="text-[var(--green)]">+{status.insertions}</span>
      )}
      {status.hasWorkingTreeChanges && status.deletions != null && (
        <span className="text-[var(--red)]">−{status.deletions}</span>
      )}
      <ChevronRight size={13} />
    </button>
  );
}
const GIT_STACKED_ACTIONS: ReadonlyArray<{
  readonly action: GitStackedAction;
  readonly label: string;
}> = [
  { action: "commit", label: "Commit" },
  { action: "push", label: "Push" },
  { action: "commit_push", label: "Commit & Push" },
  { action: "create_pr", label: "Create PR" },
  { action: "commit_push_pr", label: "Commit, Push & PR" },
];

export function GitActions({
  cwd,
  threadId,
  status,
}: {
  cwd: string;
  threadId: string;
  status?: VcsStatusInfo;
}) {
  const liveStatus = useGitStatus(cwd, !status, true);
  const gitStatus = status ?? liveStatus;
  const dirty = gitStatus?.hasWorkingTreeChanges ?? true;
  const ahead = (gitStatus?.ahead ?? 0) > 0;
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [message, setMessage] = useState("");
  const [featureBranch, setFeatureBranch] = useState(false);
  const [lastPrUrl, setLastPrUrl] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const latestRef = useRef({ cwd, threadId });
  latestRef.current = { cwd, threadId };
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    setBusy(false);
    setLastPrUrl(null);
  }, [cwd, threadId]);
  const isActionDisabled = (action: GitStackedAction): boolean => {
    if (busy) return true;
    if (!gitStatus) return false;
    if (action === "commit") return !dirty;
    if (action === "push" || action === "commit_push" || action === "commit_push_pr") {
      return !ahead && !dirty;
    }
    return false;
  };
  const run = async (action: "pull" | GitStackedAction) => {
    const backend = workspaceStore.getBackend();
    if (!backend || busy) return;
    const captured = { cwd, threadId };
    const isSame = () =>
      mountedRef.current &&
      latestRef.current.cwd === captured.cwd &&
      latestRef.current.threadId === captured.threadId;
    setBusy(true);
    try {
      if (action === "pull") {
        await backend.gitPull(captured.cwd);
        workspaceStore.pushToast("Pulled latest changes", "success");
      } else {
        const options: GitStackedActionOptions = {
          ...(featureBranch ? { featureBranch: true } : {}),
          ...(gitStatus?.branch ? { expectedBranch: gitStatus.branch } : {}),
        };
        const rawResult = backend.gitRunStackedAction
          ? await backend.gitRunStackedAction(
              captured.cwd,
              action,
              message.trim() || undefined,
              captured.threadId,
              options,
            )
          : await backend.gitRunAction(
              captured.cwd,
              action,
              message.trim() || undefined,
              captured.threadId,
              options,
            );
        const summary =
          typeof rawResult === "string"
            ? rawResult
            : rawResult?.summary || "Git action complete";
        const prUrl =
          rawResult &&
          typeof rawResult === "object" &&
          typeof rawResult.prUrl === "string" &&
          /^https?:\/\//i.test(rawResult.prUrl)
            ? rawResult.prUrl
            : null;
        if (isSame()) {
          setMessage("");
          setExpanded(false);
          if (prUrl) setLastPrUrl(prUrl);
        }
        workspaceStore.pushToast(prUrl ? `${summary} · ${prUrl}` : summary, "success");
      }
    } catch (err) {
      report(err);
    } finally {
      if (isSame()) setBusy(false);
    }
  };
  return (
    <div>
      <div className="flex gap-1">
        <button className="vi-detail-row" disabled={busy} onClick={() => void run("pull")}>
          <ArrowDownToLine size={14} />
          Pull
        </button>
        <button className="vi-detail-row" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <GitCommitHorizontal size={14} />
          Git actions…
        </button>
      </div>
      {expanded && (
        <div className="p-1 space-y-1">
          <input
            autoFocus
            className="w-full p-2 rounded-md bg-[var(--bg-app)]"
            placeholder="Commit message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <label className="flex items-center gap-2 px-1.5 py-0.5 text-[11.5px] text-[var(--text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={featureBranch}
              onChange={(e) => setFeatureBranch(e.target.checked)}
            />
            <span>Feature branch</span>
          </label>
          {GIT_STACKED_ACTIONS.map(({ action, label }) => (
            <button
              key={action}
              disabled={isActionDisabled(action)}
              className="vi-detail-row disabled:opacity-45 disabled:cursor-not-allowed"
              onClick={() => void run(action)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {lastPrUrl && (
        <a
          href={lastPrUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="vi-detail-row text-[var(--accent)]"
          title={lastPrUrl}
        >
          <ExternalLink size={13} />
          <span className="truncate grow">Open PR</span>
        </a>
      )}
    </div>
  );
}

type RepoSections = Pick<Record<Detail, boolean>, "branch" | "gitActions" | "changes">;
function RepositoryRow({ repo, show, threadId }: { repo: Repository; show: RepoSections; threadId: string }) {
  const backend = useConnectedBackend();
  const status = useGitStatus(repo.path, show.branch || show.gitActions || show.changes);
  return (
    <div>
      <button
        className="vi-detail-row"
        title={"Open " + repo.path + " in editor"}
        onClick={() => void backend?.openInEditor(repo.path).catch(report)}
      >
        <FolderGit2 size={14} />
        <span className="truncate grow">{repo.name}</span>
        {show.changes && status?.hasWorkingTreeChanges && (
          <span title="Changed files">{status.changedFilesCount} changed</span>
        )}
      </button>
      {show.branch && status?.branch && (
        <div className="truncate px-2 font-mono text-[11px] text-[var(--text-muted)]">{status.branch}</div>
      )}
      {show.gitActions && status?.isRepo && (
        <GitActions cwd={repo.path} threadId={threadId} status={status} />
      )}
    </div>
  );
}

export function Repositories({
  thread,
  cwd,
  status,
  show,
}: {
  thread: ThreadShell;
  cwd: string;
  status?: VcsStatusInfo;
  show: RepoSections;
}) {
  const [open, setOpen] = useState(false);
  const backend = useConnectedBackend();
  const [repos, setRepos] = useState<Repository[]>([]);
  useEffect(() => {
    let active = true;
    setRepos([]);
    void backend
      ?.getRepositories?.(thread.projectId, thread.worktreePath)
      .then((rows) => {
        if (active) setRepos(rows);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [backend, thread.projectId, thread.worktreePath]);
  const root = status?.rootPath ?? cwd;
  const rows = (Array.isArray(repos) ? repos : []).filter((r) => r.path !== root);
  if (!rows.length) return null;
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Repositories · {rows.length}</summary>
      {open &&
        rows.map((repo) => <RepositoryRow key={repo.path} repo={repo} show={show} threadId={thread.id} />)}
    </details>
  );
}

export function Servers({ threadId }: { threadId: string }) {
  const backend = useConnectedBackend();
  const [servers, setServers] = useState<ThreadServer[]>([]);
  useEffect(() => {
    setServers([]);
    return backend?.subscribeServers?.((all) =>
      setServers((Array.isArray(all) ? all : []).filter((s) => s?.agent?.threadId === threadId || s?.terminal?.threadId === threadId)),
    );
  }, [backend, threadId]);
  if (!servers.length) return null;
  return (
    <div>
      <div className="vi-detail-title">Servers</div>
      {servers.map((s) => (
        <div key={`${s.pid ?? ""}:${s.port}:${s.url}`} className="flex items-center">
          <button
            className="vi-detail-row min-w-0"
            title={s.url}
            onClick={() => workspaceStore.openBrowserUrl(s.url)}
          >
            <Globe size={14} />
            <span className="truncate grow">{s.processName || "Server"}</span>:{s.port}
          </button>
          {s.pid != null && s.pid > 0 && backend?.stopServer && (
            <button
              className="vi-tool"
              title={"Stop server on port " + s.port}
              onClick={() => {
                if (confirm("Stop the server on port " + s.port + "?"))
                  void backend.stopServer!(s.pid!, s.port).catch(report);
              }}
            >
              <Square size={12} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function Automations({ threadId }: { threadId: string }) {
  const backend = useConnectedBackend();
  const [tasks, setTasks] = useState<Automation[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  useEffect(() => {
    setTasks([]);
    return backend?.subscribeAutomations?.((list) =>
      setTasks((Array.isArray(list) ? list : []).filter((t) => t?.threadId === threadId)),
    );
  }, [backend, threadId]);
  if (!tasks.length) return null;
  const run = async (id: string, action: "run" | "pause" | "resume") => {
    if (!backend?.changeAutomation || busyId !== null) return;
    setBusyId(id);
    try {
      await backend.changeAutomation(id, action);
      workspaceStore.pushToast(action === "run" ? "Run requested" : "Schedule updated", "success");
    } catch (err) {
      report(err);
    } finally {
      setBusyId((cur) => (cur === id ? null : cur));
    }
  };
  return (
    <div>
      <div className="vi-detail-title">
        Automations
        {import.meta.env.VI3_SETTINGS && backend?.mode === "desktop" && (
          <button title="Manage scheduled tasks" onClick={() => workspaceStore.setActiveModal("automations")}>
            <Settings2 size={14} />
          </button>
        )}
      </div>
      {tasks.map((t) => (
        <div key={t.id} className="flex items-center gap-1 px-1 py-1">
          <div className="grow min-w-0">
            <div className="truncate" title={t.title}>
              {t.title}
            </div>
            <small className="text-[var(--text-muted)]">
              {!t.enabled
                ? "Paused"
                : (t.blockedByPolicy ??
                  (t.nextRunAt ? new Date(t.nextRunAt).toLocaleString() : t.schedule?.type))}
            </small>
          </div>
          {t.schedule?.type !== "webhook" && (
            <button
              className="vi-tool"
              disabled={busyId === t.id || !!t.blockedByPolicy || t.lastRunStatus === "running"}
              title="Run now"
              onClick={() => void run(t.id, "run")}
            >
              <Play size={13} />
            </button>
          )}
          <button
            className="vi-tool"
            disabled={busyId === t.id}
            title={t.enabled ? "Pause" : "Resume"}
            onClick={() => void run(t.id, t.enabled ? "pause" : "resume")}
          >
            {t.enabled ? <Pause size={13} /> : <Power size={13} />}
          </button>
        </div>
      ))}
    </div>
  );
}
