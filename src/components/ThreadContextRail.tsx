import { useDevicePreferences } from "../state/preferences";
import { blockOrder, sectionGroup, visibility, type Block } from "../state/threadDetails";
import { currentContext } from "../protocol/threadDetails";
import {
  useGitStatus,
  GitActions,
  Changes,
  Servers,
  Repositories,
  Automations,
  UsageMeters,
  ContextMeter,
  MachineLoad,
} from "./DetailWidgets";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BellOff,
  Bot,
  SlidersHorizontal,
  X,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Copy,
  ExternalLink,
  FolderOpen,
  GitBranch,
  GitFork,
  GitPullRequest,
  Laptop,
  ListTodo,
  LoaderCircle,
  MessageSquarePlus,
  MessagesSquare,
  Play,
  Plus,
  SquareCode,
  Tag,
  Terminal,
  Trash2,
} from "lucide-react";
import type {
  ProjectScript,
  ProjectShell,
  ThreadPlanRecord,
  ThreadProjection,
  ThreadRunRecord,
  ThreadShell,
} from "../protocol/types";
import { isThreadRunning, workspaceStore } from "../state/store";
import { formatSnoozeRemaining, isThreadSnoozed } from "./Sidebar";

const ACTIVE_RUN_STATUSES = new Set<string>(["queued", "preparing", "starting", "running", "waiting"]);
const isRunActive = (run: ThreadRunRecord) => ACTIVE_RUN_STATUSES.has(run.status);
const isStepCompleted = (status: string) => status === "completed" || status === "done";
const isStepRunning = (status: string) => status === "running" || status === "in_progress";

function arePlanStepsLive(
  thread: ThreadShell,
  runs: ReadonlyArray<ThreadRunRecord>,
  runId?: string | null,
  reportedByRunId?: string | null,
): boolean {
  const reportingRunId = reportedByRunId ?? runId;
  if (reportingRunId) {
    const reportingRun = runs.find((r) => r.id === reportingRunId);
    if (reportingRun) {
      return isRunActive(reportingRun) || (reportedByRunId == null && runs.some(isRunActive));
    }
  }
  if (runs.length > 0) return runs.some(isRunActive);
  return isThreadRunning(thread) || thread.status === "waiting";
}

export function selectThreadTasks(
  thread: ThreadShell,
  projection: ThreadProjection | null,
): Array<{ step: string; status: string }> {
  const runs = projection?.runs ?? [];
  const runOrdinals = new Map(runs.map((r) => [r.id, r.ordinal]));
  const plans = projection?.plans ?? [];

  let latestTodoPlan: ThreadPlanRecord | null = null;
  for (const plan of plans) {
    if (plan.status === "superseded") continue;
    if (plan.kind !== "todo_list" && !(plan.steps && plan.steps.length > 0)) continue;
    if (!plan.steps || plan.steps.length === 0) continue;
    const planRunId = plan.reportedByRunId ?? plan.runId ?? "";
    const bestRunId = latestTodoPlan ? (latestTodoPlan.reportedByRunId ?? latestTodoPlan.runId ?? "") : "";
    const planOrd = planRunId ? (runOrdinals.get(planRunId) ?? -1) : -1;
    const bestOrd = bestRunId ? (runOrdinals.get(bestRunId) ?? -1) : -1;
    if (!latestTodoPlan || planOrd >= bestOrd) {
      latestTodoPlan = plan;
    }
  }

  if (latestTodoPlan?.steps?.length) {
    const live = arePlanStepsLive(thread, runs, latestTodoPlan.runId, latestTodoPlan.reportedByRunId);
    return latestTodoPlan.steps.map((s) => ({
      step: s.title || s.text || "",
      status: !live && isStepRunning(s.status) ? "pending" : s.status,
    }));
  }

  const items = projection?.items ?? [];
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it && it.type === "todo_list" && Array.isArray(it.steps) && it.steps.length > 0) {
      const live = arePlanStepsLive(thread, runs, it.runId, null);
      return it.steps.map((s) => ({
        step: s.title || s.text || "",
        status: !live && isStepRunning(s.status) ? "pending" : s.status,
      }));
    }
  }

  const latestMarkdownPlan = plans.findLast((plan) => plan.status !== "superseded" && Boolean(plan.markdown));
  if (latestMarkdownPlan?.markdown) {
    const live = arePlanStepsLive(thread, runs, latestMarkdownPlan.runId, latestMarkdownPlan.reportedByRunId);
    const parsed: Array<{ step: string; status: string }> = [];
    for (const line of latestMarkdownPlan.markdown.split("\n")) {
      const m = line.match(/^\s*[-*]\s+\[([ xX~])\]\s+(.+)$/);
      if (m) {
        const rawStatus = m[1] === "x" || m[1] === "X" ? "completed" : m[1] === "~" ? "in_progress" : "pending";
        parsed.push({
          step: m[2]!.trim(),
          status: !live && isStepRunning(rawStatus) ? "pending" : rawStatus,
        });
      }
    }
    if (parsed.length > 0) return parsed;
  }

  return [];
}

const EDITOR_LABELS: Readonly<Record<string, string>> = {
  zed: "Zed",
  vscode: "VS Code",
  "vscode-insiders": "VS Code Insiders",
  vscodium: "VSCodium",
  cursor: "Cursor",
  trae: "Trae",
  kiro: "Kiro",
  antigravity: "Antigravity",
  windsurf: "Windsurf",
  idea: "IntelliJ IDEA",
  webstorm: "WebStorm",
  pycharm: "PyCharm",
  goland: "GoLand",
  clion: "CLion",
  rustrover: "RustRover",
  "file-manager": "File Manager",
};

const PREFERRED_EDITOR_KEY = "vi3code.preferredEditor";

export function formatEditorLabel(editorId: string): string {
  const known = EDITOR_LABELS[editorId];
  if (known) return known;
  return editorId
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");
}

function loadPreferredEditor(): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(PREFERRED_EDITOR_KEY) : null;
  } catch {
    return null;
  }
}

function savePreferredEditor(editorId: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(PREFERRED_EDITOR_KEY, editorId);
  } catch {}
}

function isSubagentThread(thread: ThreadShell): boolean {
  return thread.lineage?.relationshipToParent === "subagent" || thread.id.includes(":delegated-task:");
}

function isSideChatThread(thread: ThreadShell): boolean {
  return thread.lineage?.sideChat === true;
}

function threadTimeMs(thread: ThreadShell): number {
  const raw = thread.updatedAt ?? thread.latestRunCompletedAt ?? thread.createdAt;
  const parsed = raw ? Date.parse(raw) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

export interface ThreadFamilyPartition {
  readonly parent: ThreadShell | null;
  readonly activeAgents: ReadonlyArray<ThreadShell>;
  readonly previousAgents: ReadonlyArray<ThreadShell>;
  readonly forks: ReadonlyArray<ThreadShell>;
  readonly sideChats: ReadonlyArray<ThreadShell>;
}

export function partitionThreadFamily(
  current: ThreadShell,
  candidates: ReadonlyArray<ThreadShell>,
): ThreadFamilyPartition {
  const byId = new Map<string, ThreadShell>();
  for (const t of candidates) {
    if (!t?.id) continue;
    const prev = byId.get(t.id);
    if (!prev || threadTimeMs(t) >= threadTimeMs(prev)) {
      byId.set(t.id, t);
    }
  }

  const rootId = current.lineage?.rootThreadId ?? current.id;
  const parent =
    current.lineage?.parentThreadId && current.lineage.parentThreadId !== current.id
      ? (byId.get(current.lineage.parentThreadId) ?? null)
      : null;

  const activeAgents: ThreadShell[] = [];
  const previousAgents: ThreadShell[] = [];
  const forks: ThreadShell[] = [];
  const sideChats: ThreadShell[] = [];

  for (const t of byId.values()) {
    if (t.id === current.id || t.deletedAt) continue;
    const tRoot = t.lineage?.rootThreadId;
    const tParent = t.lineage?.parentThreadId;
    const belongs =
      tParent === current.id || tRoot === current.id || (rootId && (tRoot === rootId || tParent === rootId));
    if (!belongs) continue;

    if (isSideChatThread(t)) {
      sideChats.push(t);
    } else if (isSubagentThread(t)) {
      if (isThreadRunning(t) || t.status === "waiting") {
        activeAgents.push(t);
      } else {
        previousAgents.push(t);
      }
    } else if (t.id !== parent?.id && t.lineage?.relationshipToParent === "fork") {
      forks.push(t);
    }
  }

  const byNewest = (a: ThreadShell, b: ThreadShell) => threadTimeMs(b) - threadTimeMs(a);
  activeAgents.sort(byNewest);
  previousAgents.sort(byNewest);
  forks.sort(byNewest);
  sideChats.sort(byNewest);

  return { parent, activeAgents, previousAgents, forks, sideChats };
}

interface ThreadContextRailProps {
  readonly onDismiss?: () => void;
  readonly thread: ThreadShell;
  readonly project: ProjectShell | null;
  readonly projection: ThreadProjection | null;
  readonly cwd: string;
  readonly hostname?: string;
  readonly availableEditors?: ReadonlyArray<string>;
  readonly familyCandidates: ReadonlyArray<ThreadShell>;
  readonly secondaryThreadId: string | null;
}

export const ThreadContextRail: React.FC<ThreadContextRailProps> = React.memo(({
  onDismiss,
  thread,
  project,
  projection,
  cwd,
  hostname,
  availableEditors,
  familyCandidates,
  secondaryThreadId,
}) => {
  const editors = availableEditors && availableEditors.length > 0 ? availableEditors : ["zed", "vscode"];
  const [selectedEditor, setSelectedEditor] = useState<string>(() => {
    const saved = loadPreferredEditor();
    return saved && editors.includes(saved) ? saved : editors[0]!;
  });
  const activeEditor = editors.includes(selectedEditor) ? selectedEditor : editors[0]!;

  const [editorMenuOpen, setEditorMenuOpen] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [prevAgentsOpen, setPrevAgentsOpen] = useState(false);
  const [forksOpen, setForksOpen] = useState(false);
  const [tasksOpen, setTasksOpen] = useState(false);
  const [addingScript, setAddingScript] = useState(false);
  const [scriptName, setScriptName] = useState("");
  const [scriptCommand, setScriptCommand] = useState("");
  const [savingScript, setSavingScript] = useState(false);
  const savingScriptRef = useRef(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const copyTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!addingScript) return;
    return () => {
      if (workspaceStore.getState().vimMode === "INSERT") {
        workspaceStore.setVimMode("NORMAL");
      }
    };
  }, [addingScript]);

  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setNowMs(Date.now());
    };
    const interval = window.setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  const family = useMemo(() => partitionThreadFamily(thread, familyCandidates), [thread, familyCandidates]);

  const prefs = useDevicePreferences();
  const show = visibility(prefs);
  const order = blockOrder(prefs.threadDetailsOrder);
  const status = useGitStatus(cwd, show.branch || show.changes || show.gitActions, show.branch);
  const branch = status?.isRepo ? (status.branch ?? "Detached HEAD") : thread.branch;
  const pr = thread.linkedPullRequest ?? thread.branchPullRequest ?? status?.pr;
  const openOptions = () => workspaceStore.setActiveModal("details");
  const issues = thread.issues ?? [];
  const scripts = project?.scripts ?? [];
  const planSteps = useMemo(() => selectThreadTasks(thread, projection), [thread, projection]);

  const handleOpenInEditor = (editorId: string) => {
    setEditorMenuOpen(false);
    setSelectedEditor(editorId);
    savePreferredEditor(editorId);
    void workspaceStore
      .getBackend()
      ?.openInEditor(cwd, editorId)
      .then(() => workspaceStore.pushToast(`Opened in ${formatEditorLabel(editorId)}`, "info"))
      .catch((err) =>
        workspaceStore.pushToast(`Open failed: ${err instanceof Error ? err.message : String(err)}`, "error"),
      );
  };

  const handleCopyCwd = async () => {
    if (!navigator.clipboard) return workspaceStore.pushToast("Clipboard unavailable", "warning");
    try {
      await navigator.clipboard.writeText(cwd);
    } catch {
      return workspaceStore.pushToast("Could not copy path", "warning");
    }
    setCopiedPath(true);
    workspaceStore.pushToast(`Copied ${cwd}`, "info");
    window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedPath(false), 1500);
  };

  const handleAddScript = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingScriptRef.current || !project || !scriptName.trim() || !scriptCommand.trim()) return;
    savingScriptRef.current = true;
    setSavingScript(true);
    try {
      const id =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `scr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const next: ProjectScript = {
        id,
        name: scriptName.trim(),
        command: scriptCommand.trim(),
        icon: "play",
        runOnWorktreeCreate: false,
      };
      const ok = await workspaceStore.updateProjectScripts(project.id, [...scripts, next]);
      if (ok) {
        setScriptName("");
        setScriptCommand("");
        setAddingScript(false);
        if (workspaceStore.getState().vimMode === "INSERT") {
          workspaceStore.setVimMode("NORMAL");
        }
      }
    } finally {
      savingScriptRef.current = false;
      setSavingScript(false);
    }
  };

  const handleDeleteScript = (scriptId: string) => {
    if (!project) return;
    void workspaceStore.updateProjectScripts(
      project.id,
      scripts.filter((s) => s.id !== scriptId),
    );
  };

  const openRelatedThread = (targetId: string) => {
    workspaceStore.openThread(targetId, { split: true, focus: true });
  };

  const renderStatusPill = (t: ThreadShell) => {
    if (isThreadRunning(t)) {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[var(--accent)] shrink-0">
          <LoaderCircle className="w-2.5 h-2.5 animate-spin" />
          Run
        </span>
      );
    }
    if (t.status === "waiting" || t.pendingRuntimeRequest) {
      return <span className="text-[10px] font-mono text-[var(--amber)] shrink-0">Wait</span>;
    }
    if (t.status === "failed") {
      return <span className="text-[10px] font-mono text-[var(--red)] shrink-0">Err</span>;
    }
    return <span className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">Done</span>;
  };

  const blocks: Record<Block, React.ReactNode> = {
    environment: show.environment && (
      <div className="vi-detail-row">
        <Laptop size={15} />
        <span className="truncate" title={hostname}>
          {hostname || "local"}
        </span>
        <button
          className="ml-auto"
          title="Open workspace folder"
          onClick={() =>
            void workspaceStore
              .getBackend()
              ?.openInEditor(cwd, "file-manager")
              .catch(() => workspaceStore.pushToast("Could not open folder", "error"))
          }
        >
          <FolderOpen size={15} />
        </button>
      </div>
    ),
    workspace: show.workspace && (
      <button className="vi-detail-row" title={"Copy workspace path · " + cwd} onClick={handleCopyCwd}>
        <GitFork size={14} />
        <span className="shrink-0">{thread.worktreePath ? "Worktree" : "Local"}</span>
        <span className="text-[var(--text-muted)] truncate grow" dir="rtl">
          {cwd.split(/[\\/]/).filter(Boolean).at(-1) || cwd}
        </span>
        {copiedPath ? <Check size={13} /> : <Copy size={13} />}
      </button>
    ),
    openIn: show.openIn && (
      <>
        {/* Open in Editor split-button */}
        <div
          className="relative flex items-center"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setEditorMenuOpen(false);
          }}
        >
          <button
            type="button"
            title={`Open ${cwd} in ${formatEditorLabel(activeEditor)}`}
            onClick={(e) => {
              e.stopPropagation();
              handleOpenInEditor(activeEditor);
            }}
            className="flex-1 min-w-0 flex items-center gap-2 px-1.5 py-1.5 rounded-l-md text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
          >
            {activeEditor === "file-manager" ? (
              <FolderOpen className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            ) : (
              <SquareCode className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            )}
            <span className="truncate text-[12px]">Open in {formatEditorLabel(activeEditor)}</span>
          </button>
          {editors.length > 1 && (
            <button
              type="button"
              title="Choose editor"
              aria-expanded={editorMenuOpen}
              onClick={(e) => {
                e.stopPropagation();
                setEditorMenuOpen((o) => !o);
              }}
              className="px-1.5 py-1.5 rounded-r-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          )}

          {editorMenuOpen && (
            <div className="absolute left-0 right-0 top-full mt-1 z-30 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] shadow-xl py-1">
              {editors.map((ed) => (
                <button
                  key={ed}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenInEditor(ed);
                  }}
                  className={`w-full px-2.5 py-1.5 text-left text-[12px] flex items-center justify-between hover:bg-[var(--bg-hover)] cursor-pointer ${
                    ed === activeEditor ? "text-[var(--accent)] font-medium" : "text-[var(--text-primary)]"
                  }`}
                >
                  <span className="truncate">{formatEditorLabel(ed)}</span>
                  {ed === activeEditor && <Check className="w-3 h-3 shrink-0" />}
                </button>
              ))}
            </div>
          )}
        </div>
      </>
    ),
    scripts: show.scripts && (
      <>
        {/* Saved Project Scripts */}
        {scripts.length > 0 && (
          <div className="pt-1 mt-1 border-t border-[var(--border)]/60 space-y-0.5">
            {scripts.map((script) => (
              <div
                key={script.id}
                className="group flex items-center gap-1 rounded-md hover:bg-[var(--bg-hover)] pr-1"
              >
                <button
                  type="button"
                  title={`Run: ${script.command}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    workspaceStore.runProjectScript(thread.id, script);
                  }}
                  className="flex-1 min-w-0 flex items-center gap-2 px-1.5 py-1 text-left text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <Play className="w-3 h-3 text-[var(--green)] shrink-0" />
                  <span className="truncate">{script.name}</span>
                </button>
                <button
                  type="button"
                  title="Remove script"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteScript(script.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-0.5 text-[var(--text-muted)] hover:text-[var(--red)] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* + Add project script */}
        {project && !addingScript && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setAddingScript(true);
            }}
            className="w-full flex items-center gap-2 px-1.5 py-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span className="text-[12px]">Add project script</span>
          </button>
        )}

        {project && addingScript && (
          <form
            onSubmit={handleAddScript}
            onClick={(e) => e.stopPropagation()}
            className="pt-1.5 mt-1 border-t border-[var(--border)]/60 space-y-1.5"
          >
            <input
              type="text"
              value={scriptName}
              onChange={(e) => setScriptName(e.target.value)}
              onFocus={() => workspaceStore.setVimMode("INSERT")}
              onBlur={() => {
                if (workspaceStore.getState().vimMode === "INSERT") {
                  workspaceStore.setVimMode("NORMAL");
                }
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") {
                  e.preventDefault();
                  setAddingScript(false);
                  e.currentTarget.blur();
                  workspaceStore.setVimMode("NORMAL");
                }
              }}
              placeholder="Script name (e.g. Dev)"
              autoFocus
              className="w-full px-2 py-1 rounded bg-[var(--bg-app)] border border-[var(--border)] text-[11px] font-mono text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            />
            <input
              type="text"
              value={scriptCommand}
              onChange={(e) => setScriptCommand(e.target.value)}
              onFocus={() => workspaceStore.setVimMode("INSERT")}
              onBlur={() => {
                if (workspaceStore.getState().vimMode === "INSERT") {
                  workspaceStore.setVimMode("NORMAL");
                }
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") {
                  e.preventDefault();
                  setAddingScript(false);
                  e.currentTarget.blur();
                  workspaceStore.setVimMode("NORMAL");
                }
              }}
              placeholder="Command (e.g. pnpm dev)"
              className="w-full px-2 py-1 rounded bg-[var(--bg-app)] border border-[var(--border)] text-[11px] font-mono text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            />
            <div className="flex items-center justify-end gap-1">
              <button
                type="button"
                onClick={() => setAddingScript(false)}
                className="px-2 py-0.5 rounded text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingScript || !scriptName.trim() || !scriptCommand.trim()}
                className="px-2 py-0.5 rounded bg-[var(--accent)] text-[#0b0e14] font-semibold text-[11px] disabled:opacity-40 cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        )}
      </>
    ),
    branch: show.branch && (
      <>
        {/* Branch / Worktree quick button */}
        {branch && (
          <button
            type="button"
            title="Switch branch or manage worktree"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.setActiveModal("git-branch");
            }}
            className="w-full flex items-center gap-2 px-1.5 py-1 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
          >
            <GitBranch className="w-3.5 h-3.5 text-[var(--cyan)] shrink-0" />
            <span className="truncate font-mono text-[11px] grow">{branch}</span>
            {!!status?.ahead && (
              <span title="Commits ahead" className="text-[11px]">
                ↑{status.ahead}
              </span>
            )}
            {!!status?.behind && (
              <span title="Commits behind" className="text-[11px]">
                ↓{status.behind}
              </span>
            )}
          </button>
        )}
        {/* Linked PR & Issues (shown when present) */}
        {(pr || issues.length > 0) && (
          <div className="vi-detail-section space-y-1">
            {pr &&
              (pr.url && /^https?:\/\//i.test(pr.url) ? (
                <a
                  href={pr.url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-[var(--bg-panel)]/70 border border-[var(--border)]/80 hover:border-[var(--accent)]/60 text-[12px] text-[var(--text-primary)] transition-colors"
                >
                  <GitPullRequest className="w-3.5 h-3.5 text-[var(--green)] shrink-0" />
                  <span className="truncate flex-1">
                    {pr.number ? `#${pr.number} ` : ""}
                    {pr.title || "Pull Request"}
                  </span>
                  <ExternalLink className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                </a>
              ) : (
                <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-[var(--bg-panel)]/70 border border-[var(--border)]/80 text-[12px] text-[var(--text-primary)]">
                  <GitPullRequest className="w-3.5 h-3.5 text-[var(--green)] shrink-0" />
                  <span className="truncate flex-1">
                    {pr.number ? `#${pr.number} ` : ""}
                    {pr.title || "Pull Request"}
                  </span>
                </div>
              ))}
            {issues.map((issue, i) =>
              issue.url && /^https?:\/\//i.test(issue.url) ? (
                <a
                  key={`${issue.displayKey ?? i}`}
                  href={issue.url}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center gap-2 px-2 py-1 rounded-md hover:bg-[var(--bg-hover)] text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Tag className="w-3 h-3 text-[var(--purple)] shrink-0" />
                  <span className="truncate">
                    {issue.displayKey ? `${issue.displayKey} · ` : ""}
                    {issue.title || "Issue"}
                  </span>
                </a>
              ) : (
                <div
                  key={`${issue.displayKey ?? i}`}
                  className="flex items-center gap-2 px-2 py-1 rounded-md text-[11.5px] text-[var(--text-secondary)]"
                >
                  <Tag className="w-3 h-3 text-[var(--purple)] shrink-0" />
                  <span className="truncate">
                    {issue.displayKey ? `${issue.displayKey} · ` : ""}
                    {issue.title || "Issue"}
                  </span>
                </div>
              ),
            )}
          </div>
        )}
      </>
    ),
    git: (
      <>
        {show.changes && status?.isRepo && <Changes status={status} />}
        {show.gitActions && status?.isRepo && <GitActions key={cwd} cwd={cwd} threadId={thread.id} />}
      </>
    ),
    repositories: show.repositories && <Repositories show={show} thread={thread} cwd={cwd} status={status} />,
    servers: show.servers && <Servers key={thread.id} threadId={thread.id} />,
    automations: show.automations && <Automations key={thread.id} threadId={thread.id} />,
    relationships: (
      <>
        {show.lineage && (
          <>
            {/* Lineage & Agents Section */}
            <div className="vi-detail-section space-y-1">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-medium text-[var(--text-muted)]">Lineage</span>
                <div className="flex items-center gap-1 text-[var(--text-muted)]">
                  <button
                    type="button"
                    title="Fork thread"
                    onClick={(e) => {
                      e.stopPropagation();
                      void workspaceStore.forkThread(thread.id, { openInSplit: true });
                    }}
                    className="p-0.5 rounded hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <GitFork className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Open terminal"
                    onClick={(e) => {
                      e.stopPropagation();
                      workspaceStore.toggleInspector("terminal");
                    }}
                    className="p-0.5 rounded hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <Terminal className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Parent thread link */}
              {family.parent && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    workspaceStore.openThread(family.parent!.id, { focus: true });
                  }}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
                >
                  <GitFork className="w-3.5 h-3.5 text-[var(--accent)] shrink-0 rotate-180" />
                  <span className="truncate">{family.parent.title}</span>
                </button>
              )}

              {/* Active running / waiting agents */}
              {family.activeAgents.map((agent) => {
                const isOpen = secondaryThreadId === agent.id;
                return (
                  <button
                    key={agent.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openRelatedThread(agent.id);
                    }}
                    className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] transition-colors cursor-pointer text-left ${
                      isOpen
                        ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-focus)]"
                        : "text-[var(--text-primary)] bg-[var(--bg-panel)]/60 hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <Bot className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                    <span className="truncate flex-1">{agent.title}</span>
                    {renderStatusPill(agent)}
                  </button>
                );
              })}

              {/* Previous agents collapsible row */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (family.previousAgents.length > 0) setPrevAgentsOpen((o) => !o);
                }}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] transition-colors text-left ${
                  family.previousAgents.length > 0
                    ? "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    : "text-[var(--text-muted)]/70 cursor-default"
                }`}
              >
                <Bot className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate flex-1">Previous agents</span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  {family.previousAgents.length}
                </span>
                {family.previousAgents.length > 0 &&
                  (prevAgentsOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                  ))}
              </button>

              {prevAgentsOpen && family.previousAgents.length > 0 && (
                <div className="pl-2 space-y-0.5">
                  {family.previousAgents.map((agent) => {
                    const isOpen = secondaryThreadId === agent.id;
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openRelatedThread(agent.id);
                        }}
                        className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-md text-[11.5px] transition-colors cursor-pointer text-left ${
                          isOpen
                            ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-focus)]"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <span className="truncate flex-1">{agent.title}</span>
                        {renderStatusPill(agent)}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Forks collapsible row (when forks exist) */}
              {family.forks.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setForksOpen((o) => !o);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
                  >
                    <GitFork className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate flex-1">Forks</span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {family.forks.length}
                    </span>
                    {forksOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    )}
                  </button>
                  {forksOpen && (
                    <div className="pl-2 space-y-0.5">
                      {family.forks.map((fork) => (
                        <button
                          key={fork.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openRelatedThread(fork.id);
                          }}
                          className={`w-full flex items-center gap-1.5 px-2 py-1.5 rounded-md text-[11.5px] transition-colors cursor-pointer text-left ${
                            secondaryThreadId === fork.id
                              ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-focus)]"
                              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          }`}
                        >
                          <span className="truncate flex-1">{fork.title}</span>
                          {renderStatusPill(fork)}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}
        {show.sideChats && (
          <>
            {/* Side Chats Section */}
            <div className="vi-detail-section space-y-1">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-medium text-[var(--text-muted)]">Side chats</span>
                <button
                  type="button"
                  title="New side chat (opens beside thread)"
                  onClick={(e) => {
                    e.stopPropagation();
                    void workspaceStore.forkThread(thread.id, { sideChat: true, openInSplit: true });
                  }}
                  className="p-0.5 rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                </button>
              </div>

              {family.sideChats.length === 0 ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void workspaceStore.forkThread(thread.id, { sideChat: true, openInSplit: true });
                  }}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Start a side chat</span>
                </button>
              ) : (
                family.sideChats.map((sc) => {
                  const isOpen = secondaryThreadId === sc.id;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openRelatedThread(sc.id);
                      }}
                      className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] transition-colors cursor-pointer text-left ${
                        isOpen
                          ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-focus)]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <MessagesSquare className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                      <span className="truncate flex-1">{sc.title}</span>
                      {renderStatusPill(sc)}
                    </button>
                  );
                })
              )}
            </div>
          </>
        )}
      </>
    ),
    tasks: show.tasks && (
      <>
        {/* Active Plan Checklist (shown when the agent has a live plan) */}
        {planSteps.length > 0 && (
          <div className="vi-detail-section space-y-1">
            <button
              className="flex items-center justify-between px-1 w-full"
              aria-expanded={tasksOpen}
              onClick={() => setTasksOpen(!tasksOpen)}
            >
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                <ListTodo className="w-3.5 h-3.5" />
                Tasks
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {planSteps.filter((s) => isStepCompleted(s.status)).length}/{planSteps.length}
              </span>
              {tasksOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
            <div className="space-y-1 px-1">
              {(tasksOpen
                ? planSteps
                : [
                    planSteps.find((s) => isStepRunning(s.status)) ??
                      planSteps.find((s) => !isStepCompleted(s.status)) ?? { step: "All done", status: "done" },
                  ]
              ).map((step, idx) => (
                <div key={idx} className="flex items-start gap-1.5 text-[11.5px] leading-snug">
                  {isStepCompleted(step.status) ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--green)] shrink-0 mt-0.5" />
                  ) : isStepRunning(step.status) ? (
                    <LoaderCircle className="w-3.5 h-3.5 text-[var(--accent)] animate-spin shrink-0 mt-0.5" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 mt-0.5" />
                  )}
                  <span
                    className={
                      isStepCompleted(step.status)
                        ? "text-[var(--text-muted)] line-through"
                        : "text-[var(--text-secondary)]"
                    }
                  >
                    {step.step}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </>
    ),
    usage: show.usage && <UsageMeters thread={thread} />,
    context: show.context && <ContextMeter usage={currentContext(thread, projection)} />,
    machineLoad: show.machineLoad && <MachineLoad />,
  };
  return (
    <aside
      aria-label="Thread details"
      data-drawer={!!onDismiss || undefined}
      className="vi-details"
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest("input,textarea")) return;
        e.preventDefault();
        openOptions();
      }}
      onKeyDown={(e) => {
        if (
          e.target instanceof HTMLElement &&
          e.target.closest("button,a,summary") &&
          ["Enter", " ", "Tab"].includes(e.key)
        )
          e.stopPropagation();
        if (e.key === "Escape" && editorMenuOpen) {
          e.stopPropagation();
          setEditorMenuOpen(false);
        } else if (e.key === "Escape" && onDismiss) {
          e.stopPropagation();
          onDismiss();
        }
      }}
    >
      <div className="vi-details-head">
        <button
          autoFocus={!!onDismiss}
          data-details-trigger
          title="Show in thread details (Space i)"
          onClick={openOptions}
          aria-haspopup="menu"
        >
          Thread details <SlidersHorizontal size={14} />
        </button>
        {onDismiss && (
          <button title="Close thread details" onClick={onDismiss}>
            <X size={15} />
          </button>
        )}
      </div>
      <div className="vi-details-body">
        {isThreadSnoozed(thread, nowMs) && (
          <div className="flex items-center gap-2 px-2 py-1.5 mb-1.5 rounded-lg border border-[var(--amber)]/35 bg-[var(--amber)]/10 text-[11.5px]">
            <Clock className="w-3.5 h-3.5 text-[var(--amber)] shrink-0" />
            <span className="text-[var(--text-primary)] truncate flex-1">
              Snoozed · {formatSnoozeRemaining(thread.snoozedUntil!, nowMs)}
            </span>
            <button
              type="button"
              onClick={() => void workspaceStore.unsnoozeThread(thread.id)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border)] text-[10.5px] font-mono text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer shrink-0"
            >
              <BellOff className="w-2.5 h-2.5" />
              Wake
            </button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1 px-1 mb-1.5">
          {(thread.tags ?? []).map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => workspaceStore.setActiveModal("thread-tags", thread.id)}
              className="px-1.5 py-0.5 rounded bg-[var(--bg-panel)] border border-[var(--border)] text-[10.5px] font-mono text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer"
            >
              #{tag}
            </button>
          ))}
          <button
            type="button"
            onClick={() => workspaceStore.setActiveModal("thread-tags", thread.id)}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-dashed border-[var(--border)] text-[10.5px] font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer"
          >
            <Tag className="w-2.5 h-2.5" />
            <span>+ Tag</span>
          </button>
        </div>
        {order.map((id) => (
          <div key={id} data-block={id} data-group={sectionGroup(id)}>
            {blocks[id]}
          </div>
        ))}
        <button className="vi-empty-details vi-detail-row" onClick={openOptions}>
          <SlidersHorizontal size={14} />
          Choose what to show
        </button>
        <div className="mt-2 pt-2 border-t border-[var(--border)]/60">
          <button
            type="button"
            onClick={() => workspaceStore.requestDeleteThread(thread.id)}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] text-[var(--red)]/85 hover:text-[var(--red)] hover:bg-[var(--red-soft)] transition-colors cursor-pointer text-left"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>Delete thread…</span>
          </button>
        </div>
      </div>
    </aside>
  );
});
