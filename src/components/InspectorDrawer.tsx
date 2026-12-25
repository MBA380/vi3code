import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Media } from "./RichMarkdown";
import { mediaKind } from "./workspaceMedia";
import { extractTerminalLinks } from "./terminalLinks";
import type { Terminal as XTerm } from "@xterm/xterm";
import { Globe, FileDiff, FolderTree, MessageSquarePlus, MoreHorizontal, RefreshCw, Terminal as TerminalIcon, X } from "lucide-react";
import type { TerminalSummaryInfo, DiffFileStat, DiffPreviewData, BranchCommitInfo, ThreadTurnDiff, VcsStatusInfo } from "../protocol/types";
import { type WorkspaceState, useWorkspaceSelector, workspaceStore } from "../state/store";
import {
  type DiffScope,
  getDiffPanelState,
  getThreadDiffScope,
  getTurnSelection,
  isTestFilePath,
  reconcileTurnSelection,
  setThreadDiffScope,
  setTurnSelection,
  subscribeDiffPanelState,
  toggleDiffViewMode,
  toggleHideTestFiles,
  toggleIgnoreWhitespace,
} from "../state/diffPanelStore";
import {
  type DraftReviewComment,
  type ReviewCommentSide,
  addComment as addReviewComment,
  getComments as getReviewComments,
  removeComment as removeReviewComment,
  subscribe as subscribeReviewComments,
} from "../state/reviewComments";
import { defaultRegion, indexDiff, inputDirection, nextMatch } from "../vim/navigation";
import type { InspectorTab, PaneRegion, VimAction } from "../vim/types";

const LazyBrowserPane = React.lazy(() =>
  import("./BrowserPane").then((m) => ({ default: m.BrowserPane })),
);

const DIFF_LINE_CAP = 2000;
const FILE_LINE_CAP = 1500;
const TERMINAL_ACTIVE_STORAGE_KEY = "vi3code:terminal-active:v1";
const EMPTY_REVIEW_COMMENTS: readonly DraftReviewComment[] = Object.freeze([]);
const terminalResumeState = new Map<string, { sequence?: number; sessionGeneration?: number }>();

function readPersistedTerminalTabs(): Record<string, string> {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(TERMINAL_ACTIVE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v) result[k] = v;
    }
    return result;
  } catch {
    return {};
  }
}

function readPersistedTerminalTab(key: string): string | undefined {
  return readPersistedTerminalTabs()[key];
}

function writePersistedTerminalTab(key: string, terminalId: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    const all = readPersistedTerminalTabs();
    if (terminalId) all[key] = terminalId;
    else delete all[key];
    localStorage.setItem(TERMINAL_ACTIVE_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota/access errors.
  }
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function guessFenceLanguage(filePath: string): string | undefined {
  const ext = filePath.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "ts": return "ts";
    case "tsx": return "tsx";
    case "js":
    case "mjs":
    case "cjs": return "js";
    case "jsx": return "jsx";
    case "py": return "python";
    case "rs": return "rust";
    case "go": return "go";
    case "css": return "css";
    case "scss": return "scss";
    case "html":
    case "htm": return "html";
    case "json": return "json";
    case "md":
    case "mdx": return "markdown";
    case "sh":
    case "bash":
    case "zsh": return "bash";
    case "yml":
    case "yaml": return "yaml";
    case "toml": return "toml";
    case "sql": return "sql";
    case "xml": return "xml";
    case "java": return "java";
    case "kt": return "kotlin";
    case "swift": return "swift";
    case "c":
    case "h": return "c";
    case "cpp":
    case "cc":
    case "hpp": return "cpp";
    default: return undefined;
  }
}

function parseTurnDiffToPreview(turnDiff: ThreadTurnDiff, title: string): DiffPreviewData {
  const rawDiff =
    turnDiff.diff && turnDiff.diff.trim().length > 0
      ? turnDiff.diff
      : (turnDiff.repositories ?? [])
          .map((repo) => repo.diff)
          .filter((chunk) => Boolean(chunk && chunk.trim().length > 0))
          .join("\n");
  const files: DiffFileStat[] = [];
  if (rawDiff) {
    let currentPath: string | null = null;
    let additions = 0;
    let deletions = 0;
    const flush = () => {
      if (currentPath !== null) {
        files.push({ path: currentPath, additions, deletions });
      }
      currentPath = null;
      additions = 0;
      deletions = 0;
    };
    for (const line of rawDiff.split("\n")) {
      if (line.startsWith("diff --git ")) {
        flush();
        const bIdx = line.lastIndexOf(" b/");
        if (bIdx >= 0) {
          currentPath = line.slice(bIdx + 3).trim();
        } else {
          const parts = line.trim().split(/\s+/);
          currentPath = (parts[parts.length - 1] ?? "").replace(/^[ab]\//, "") || "unknown";
        }
      } else if (currentPath !== null) {
        if (line.startsWith("+") && !line.startsWith("+++ ")) additions++;
        else if (line.startsWith("-") && !line.startsWith("--- ")) deletions++;
      }
    }
    flush();
  }
  return {
    title,
    diff: rawDiff,
    files,
    truncated: turnDiff.truncated,
  };
}

function filterUnifiedDiffByPaths(diffText: string, allowedPaths: ReadonlySet<string>): string {
  if (!diffText) return "";
  const lines = diffText.split("\n");
  const out: string[] = [];
  let includeSection = true;
  let sawHeader = false;
  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      sawHeader = true;
      const bIdx = line.lastIndexOf(" b/");
      const filePath = bIdx >= 0 ? line.slice(bIdx + 3).trim() : "";
      includeSection = !filePath || allowedPaths.has(filePath);
    }
    if (includeSection || !sawHeader) out.push(line);
  }
  return out.join("\n");
}

interface AnnotatedDiffLine {
  readonly raw: string;
  readonly index: number;
  readonly filePath: string | null;
  readonly kind: "header" | "meta" | "hunk" | "add" | "del" | "ctx";
  readonly oldLine?: number;
  readonly newLine?: number;
}

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

function annotateDiffLines(lines: readonly string[], files: readonly { path: string }[]): AnnotatedDiffLine[] {
  const bySuffix = new Map(files.map((f) => [" b/" + f.path, f.path]));
  let currentFile: string | null = files[0]?.path ?? null;
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  const result: AnnotatedDiffLine[] = new Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    if (raw.startsWith("diff --git ")) {
      const start = raw.indexOf(" b/");
      const matched =
        start >= 0
          ? bySuffix.get(raw.slice(start)) ?? bySuffix.get(raw.slice(raw.lastIndexOf(" b/"))) ?? raw.slice(raw.lastIndexOf(" b/") + 3).trim()
          : null;
      currentFile = matched;
      inHunk = false;
      result[i] = { raw, index: i, filePath: currentFile, kind: "header" };
    } else if (raw.startsWith("@@")) {
      const m = raw.match(HUNK_HEADER_RE);
      oldLine = m ? Number.parseInt(m[1]!, 10) : 1;
      newLine = m ? Number.parseInt(m[2]!, 10) : 1;
      inHunk = true;
      result[i] = { raw, index: i, filePath: currentFile, kind: "hunk" };
    } else if (!inHunk || raw.startsWith("--- ") || raw.startsWith("+++ ") || raw.startsWith("index ") || raw.startsWith("\\ No newline")) {
      result[i] = { raw, index: i, filePath: currentFile, kind: "meta" };
    } else if (raw.startsWith("+")) {
      const lineNo = newLine++;
      result[i] = { raw, index: i, filePath: currentFile, kind: "add", newLine: lineNo };
    } else if (raw.startsWith("-")) {
      const lineNo = oldLine++;
      result[i] = { raw, index: i, filePath: currentFile, kind: "del", oldLine: lineNo };
    } else {
      const o = oldLine++;
      const n = newLine++;
      result[i] = { raw, index: i, filePath: currentFile, kind: "ctx", oldLine: o, newLine: n };
    }
  }
  return result;
}

type SplitDiffRow =
  | { readonly kind: "single"; readonly line: AnnotatedDiffLine }
  | { readonly kind: "pair"; readonly left?: AnnotatedDiffLine; readonly right?: AnnotatedDiffLine; readonly key: string };

function buildSplitDiffRows(lines: readonly AnnotatedDiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.kind === "header" || line.kind === "meta" || line.kind === "hunk") {
      rows.push({ kind: "single", line });
      i++;
      continue;
    }
    if (line.kind === "ctx") {
      rows.push({ kind: "pair", left: line, right: line, key: `ctx-${line.index}` });
      i++;
      continue;
    }
    const dels: AnnotatedDiffLine[] = [];
    const adds: AnnotatedDiffLine[] = [];
    while (i < lines.length && lines[i]!.kind === "del") {
      dels.push(lines[i]!);
      i++;
    }
    while (i < lines.length && lines[i]!.kind === "add") {
      adds.push(lines[i]!);
      i++;
    }
    const count = Math.max(dels.length, adds.length);
    for (let k = 0; k < count; k++) {
      rows.push({
        kind: "pair",
        left: dels[k],
        right: adds[k],
        key: `pair-${dels[k]?.index ?? "n"}-${adds[k]?.index ?? "n"}`,
      });
    }
  }
  return rows;
}

interface InlineCommentTarget {
  readonly filePath: string;
  readonly line: number;
  readonly side?: ReviewCommentSide;
  readonly diffSnippet: string;
}

const InlineCommentComposer: React.FC<{
  readonly target: InlineCommentTarget;
  readonly onSubmit: (body: string) => void;
  readonly onCancel: () => void;
}> = ({ target, onSubmit, onCancel }) => {
  const [body, setBody] = useState("");
  const submit = () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
  };
  return (
    <div
      className="my-1 mx-1 p-2 rounded border border-[var(--border-focus)] bg-[var(--bg-elevated)] font-sans text-xs whitespace-normal"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2 mb-1 font-mono text-[10px] text-[var(--text-muted)]">
        <span className="truncate">
          Comment on {target.filePath}:L{target.line}
          {target.side === "old" ? " (old)" : ""}
        </span>
        <span>Ctrl+Enter save · Esc cancel</span>
      </div>
      <textarea
        autoFocus
        rows={2}
        value={body}
        placeholder="Write review comment…"
        onFocus={() => workspaceStore.setVimMode("INSERT")}
        onBlur={() => {
          if (workspaceStore.getState().vimMode === "INSERT") workspaceStore.setVimMode("NORMAL");
        }}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            if (workspaceStore.getState().vimMode === "INSERT") workspaceStore.setVimMode("NORMAL");
            onCancel();
            return;
          }
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (workspaceStore.getState().vimMode === "INSERT") workspaceStore.setVimMode("NORMAL");
            submit();
          }
        }}
        className="w-full px-2 py-1.5 rounded bg-[var(--bg-panel)] border border-[var(--border)] focus:border-[var(--border-focus)] outline-none font-mono text-[11px] text-[var(--text-primary)] resize-y"
      />
      <div className="flex items-center justify-end gap-1.5 mt-1.5">
        <button
          type="button"
          className={pill}
          onClick={() => {
            if (workspaceStore.getState().vimMode === "INSERT") workspaceStore.setVimMode("NORMAL");
            onCancel();
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!body.trim()}
          className="rounded py-1 px-2 text-[11px] font-mono bg-[var(--accent)] text-[var(--bg-status)] font-semibold disabled:opacity-40 cursor-pointer"
          onClick={() => {
            if (workspaceStore.getState().vimMode === "INSERT") workspaceStore.setVimMode("NORMAL");
            submit();
          }}
        >
          Add comment
        </button>
      </div>
    </div>
  );
};

const InlineCommentList: React.FC<{
  readonly comments: readonly DraftReviewComment[];
  readonly threadId: string;
}> = ({ comments, threadId }) => {
  if (comments.length === 0) return null;
  return (
    <div
      className="my-1 mx-1 space-y-1 font-sans text-xs whitespace-normal"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {comments.map((comment) => (
        <div
          key={comment.id}
          className="flex items-start gap-2 px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
        >
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[10px] text-[var(--accent)]">
              L{comment.startLine}
              {comment.endLine !== comment.startLine ? `-${comment.endLine}` : ""}
              {comment.side === "old" ? " (old)" : ""}
            </div>
            <div className="text-[11px] break-words whitespace-pre-wrap">{comment.body}</div>
          </div>
          <button
            type="button"
            title="Remove comment"
            className="shrink-0 p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--red)] hover:bg-[var(--bg-hover)] cursor-pointer"
            onClick={() => removeReviewComment(threadId, comment.id)}
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      ))}
    </div>
  );
};

export interface InspectorNavigation {
  handle(action: VimAction): boolean;
}

function listMotion(action: VimAction, current: number, max: number) {
  if (action.type === "cursor.move") return Math.max(0, Math.min(max, current + action.delta));
  if (action.type === "cursor.top") return 0;
  if (action.type === "cursor.bottom") return max;
  if (action.type === "cursor.line") return Math.min(max, action.index);
  return null;
}

interface InspectorDrawerProps {
  readonly navigationRef: React.RefObject<InspectorNavigation | null>;
  readonly overlay?: boolean;
  readonly hasPendingChord?: boolean;
  readonly edgeHit?: NonNullable<WorkspaceState["edgeHint"]>["side"];
  readonly open: boolean;
  readonly active: boolean;
  readonly tab: InspectorTab;
  readonly cursor: number;
  readonly threadId: string | null;
  readonly cwd: string;
  readonly environmentId?: string;
  readonly fileToOpen: string | null;
  readonly filesMode: "tree" | "grep";
  readonly grepQuery: string;
  readonly browserPendingUrl: string | null;
}

export const InspectorDrawer: React.FC<InspectorDrawerProps> = React.memo(({
  navigationRef,
  overlay = false,
  hasPendingChord = false,
  edgeHit,
  open,
  active,
  tab,
  cursor,
  threadId,
  cwd,
  environmentId,
  fileToOpen,
  filesMode,
  grepQuery,
  browserPendingUrl,
}) => {
  const backend = workspaceStore.getBackend();
  const activeRegion = useWorkspaceSelector(state => state.activeRegion);
  const focusRequest = useWorkspaceSelector(state => state.focusRequest);
  const region = active ? activeRegion : undefined;
  const drawer = useRef<HTMLElement>(null);

  React.useLayoutEffect(() => {
    if (!region || focusRequest?.region !== region || workspaceStore.getState().activeModal) return;
    if (region === "diff-list" || region === "diff-preview" || region === "files-list" || region === "files-preview") {
      drawer.current?.querySelector<HTMLElement>(`[data-inspector-region="${region}"]`)?.focus({ preventScroll: true });
    }
  }, [region, focusRequest]);
  const [revision, setRevision] = useState(0);
  const refreshDiff = useCallback(() => setRevision((r) => r + 1), []);
  const [loading, setLoading] = useState(false);
  const [browserMounted, setBrowserMounted] = useState(tab === "browser");
  useEffect(() => {
    if (open && tab === "browser") setBrowserMounted(true);
  }, [open, tab]);
  const termHostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const focusTerminalNonce = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().focusTerminalNonce,
  );
  const lastConsumedTerminalNonceRef = useRef(focusTerminalNonce);
  const sessionsRef = useRef<HTMLDivElement>(null);
  const [sessions, setSessions] = useState<Record<string, Session>>({});
  const [metadataSource, setMetadataSource] = useState<{ backend: typeof backend; environmentId?: string }>();
  useEffect(() => {
    if (!open || !backend?.subscribeTerminalMetadata) return;
    let live = true;
    // Older servers may never emit a snapshot.
    const fallback = window.setTimeout(() => setMetadataSource({ backend, environmentId }), 2000);
    const unsubscribe = backend.subscribeTerminalMetadata((ev) => {
      if (!live) return;
      if (ev.type === "snapshot") {
        if (!Array.isArray(ev.terminals)) return;
        window.clearTimeout(fallback);
        setSessions((prev) => {
          const next = { ...prev };
          const grouped = new Map<string, TerminalSummaryInfo[]>();
          for (const summary of ev.terminals) {
            const k = JSON.stringify([environmentId, summary.threadId]);
            const group = grouped.get(k) ?? [];
            group.push(summary);
            grouped.set(k, group);
          }
          for (const k of new Set([...Object.keys(prev), ...grouped.keys()])) {
            if (JSON.parse(k)[0] !== (environmentId ?? null)) continue;
            const old = prev[k] ?? emptySession;
            const summaries = new Map((grouped.get(k) ?? []).map((t) => [t.terminalId, t]));
            const pending = old.ids.filter((id) => !old.summaries.has(id) && !summaries.has(id));
            const ids = [...summaries.keys(), ...pending];
            const persisted = readPersistedTerminalTab(k);
            const activeId =
              old.active && ids.includes(old.active)
                ? old.active
                : persisted && ids.includes(persisted)
                  ? persisted
                  : (ids[0] ?? "");
            next[k] = { ...old, summaries, ids, active: activeId };
          }
          return next;
        });
        setMetadataSource({ backend, environmentId });
      } else if (ev.type === "upsert") {
        const t = ev.terminal;
        const k = JSON.stringify([environmentId, t.threadId]);
        setSessions((prev) => {
          const old = prev[k] ?? emptySession;
          const ids = old.ids.includes(t.terminalId) ? old.ids : [...old.ids, t.terminalId];
          const summaries = new Map(old.summaries).set(t.terminalId, t);
          return { ...prev, [k]: { ...old, ids, summaries, active: old.active || t.terminalId } };
        });
      } else {
        const k = JSON.stringify([environmentId, ev.threadId]);
        setSessions((prev) => removeTerminal(prev, k, ev.terminalId));
      }
    });
    return () => {
      live = false;
      window.clearTimeout(fallback);
      unsubscribe();
      setMetadataSource(undefined);
    };
  }, [open, backend, environmentId]);

  const key = JSON.stringify([environmentId, threadId]);
  const ready = !backend?.subscribeTerminalMetadata || (metadataSource?.backend === backend && metadataSource.environmentId === environmentId);
  const session = sessions[key] ?? emptySession;
  const activeTermId = session.active;
  useEffect(() => {
    if (threadId && activeTermId) {
      writePersistedTerminalTab(key, activeTermId);
    }
  }, [key, threadId, activeTermId]);
  useEffect(() => {
    if (!ready || !threadId || !open || tab !== "terminal") return;
    setSessions((prev) => {
      if (prev[key]) return prev;
      const persisted = readPersistedTerminalTab(key);
      if (persisted) {
        return {
          ...prev,
          [key]: { ids: [persisted], active: persisted, next: 2, summaries: new Map() },
        };
      }
      return { ...prev, [key]: newTerminal(emptySession) };
    });
  }, [ready, key, threadId, open, tab]);

  function changeSession(update: (current: Session) => Session) {
    setSessions((prev) => ({ ...prev, [key]: update(prev[key] ?? emptySession) }));
  }
  async function closeTerm(id: string) {
    if (!backend || !threadId) return;
    try {
      await backend.closeTerminal(threadId, id);
      terminalResumeState.delete(`${environmentId ?? ""}\0${threadId}\0${id}`);
      setSessions((prev) => {
        const next = removeTerminal(prev, key, id);
        writePersistedTerminalTab(key, next[key]?.active ?? "");
        return next;
      });
    } catch (err) {
      report(err);
    }
  }
  // Attach real xterm.js PTY when Terminal tab is active
  useEffect(() => {
    if (!ready || !activeTermId || !open || tab !== "terminal" || !threadId || !termHostRef.current) return;
    if (!backend) return;

    let disposed = false;
    let cleanup: (() => void) | undefined;

    void (async () => {
      const [{ Terminal: XTermCtor }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
      ]);
      const host = termHostRef.current;
      if (disposed || !host) return;

      const readTermTheme = () => {
        const styles = getComputedStyle(document.documentElement);
        const v = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
        return {
          background: v("--bg-status", "#0b0e14"),
          foreground: v("--text-primary", "#d8dee9"),
          cursor: v("--accent", "#7aa2f7"),
          selectionBackground: v("--accent-soft", "rgba(122,162,247,0.3)"),
          black: v("--bg-sidebar", "#15161e"),
          red: v("--red", "#f7768e"),
          green: v("--green", "#9ece6a"),
          yellow: v("--amber", "#e0af68"),
          blue: v("--accent", "#7aa2f7"),
          magenta: v("--purple", "#bb9af7"),
          cyan: v("--cyan", "#7dcfff"),
          white: v("--text-secondary", "#a9b1d6"),
        };
      };

      const term = new XTermCtor({
        cursorBlink: true,
        fontSize: 12,
        fontFamily: '"JetBrains Mono", "Fira Code", ui-monospace, monospace',
        theme: readTermTheme(),
      });
      let lastTheme = workspaceStore.getState().theme;
      const unsubTheme = workspaceStore.subscribe(() => {
        const nextTheme = workspaceStore.getState().theme;
        if (nextTheme !== lastTheme) {
          lastTheme = nextTheme;
          term.options.theme = readTermTheme();
        }
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(host);
      termRef.current = term;
      const enter = () => {
        selectRegion("terminal");
        workspaceStore.setVimMode("INSERT");
      };
      const leave = () => {
        if (workspaceStore.getState().vimMode === "INSERT") workspaceStore.setVimMode("NORMAL");
      };
      const release = (event: FocusEvent) => {
        if (event.relatedTarget instanceof Node && host.contains(event.relatedTarget)) return;
        leave();
        const state = workspaceStore.getState();
        if (state.activePane === "inspector" && state.activeRegion === "terminal") {
          workspaceStore.setActiveRegion("terminal-sessions");
        }
      };
      host.addEventListener("focusin", enter);
      host.addEventListener("focusout", release);
      try {
        fit.fit();
      } catch {
        // Host may not have measurable dimensions yet.
      }
      const focusRaf = requestAnimationFrame(() => {
        if (!disposed && canFocusTerminal()) term.focus();
      });

      let ctrlBackslashPending = false;
      term.attachCustomKeyEventHandler((ev) => {
        if (ev.type !== "keydown" || ev.defaultPrevented || ev.isComposing || workspaceStore.getState().activeModal) return true;
        // Single-chord escape from terminal back to Inspector NORMAL mode
        if ((ev.shiftKey || ev.altKey) && ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          ctrlBackslashPending = false;
          term.blur();
          workspaceStore.focusPane("inspector", "terminal-sessions");
          return false;
        }
        // Neovim terminal escape: Ctrl+\ followed by Ctrl+n returns to NORMAL mode
        if (ev.ctrlKey && ev.key === "\\") {
          ev.preventDefault();
          ctrlBackslashPending = true;
          return false;
        }
        if (ctrlBackslashPending && ev.ctrlKey && ev.key.toLowerCase() === "n") {
          ev.preventDefault();
          ev.stopPropagation();
          ctrlBackslashPending = false;
          term.blur();
          workspaceStore.focusPane("inspector", "terminal-sessions");
          return false;
        }
        ctrlBackslashPending = false;
        // Preserve shell shortcuts (including Ctrl+l) while supporting Option-key layouts.
        if (!ev.shiftKey && !ev.metaKey && ev.ctrlKey !== ev.altKey && !ev.getModifierState("AltGraph")) {
          const key = ev.key.toLowerCase();
          const left = key === "h" || (ev.altKey && ev.code === "KeyH");
          const right = ev.altKey && (key === "l" || ev.code === "KeyL");
          if (left || right) {
            ev.preventDefault();
            ev.stopPropagation();
            term.blur();
            workspaceStore.focusDirection(left ? "left" : "right");
            return false;
          }
        }
        return true;
      });

      const linkProvider = term.registerLinkProvider({
        provideLinks(bufferLineNumber, callback) {
          const bufLine = term.buffer.active.getLine(bufferLineNumber - 1);
          const text = bufLine?.translateToString(true) ?? "";
          if (!text) {
            callback(undefined);
            return;
          }
          const matches = extractTerminalLinks(text, cwd);
          if (matches.length === 0) {
            callback(undefined);
            return;
          }
          const normalizedCwd = cwd.replace(/\/+$/, "");
          callback(
            matches.map((m) => ({
              text: m.text,
              range: {
                start: { x: m.startIndex + 1, y: bufferLineNumber },
                end: { x: m.endIndex, y: bufferLineNumber },
              },
              activate() {
                if (term.hasSelection()) return;
                if (m.kind === "url" && m.url) {
                  if (window.desktopBridge?.openExternal) {
                    void window.desktopBridge.openExternal(m.url);
                  } else {
                    workspaceStore.openBrowserUrl(m.url);
                  }
                } else if (m.kind === "file" && m.path) {
                  const relPath =
                    normalizedCwd && m.path.startsWith(normalizedCwd + "/")
                      ? m.path.slice(normalizedCwd.length + 1)
                      : m.path;
                  workspaceStore.openFileInInspector(relPath);
                }
              },
            })),
          );
        },
      });

      let terminalEnded = false;
      const onDataSub = term.onData((data) => {
        if (terminalEnded) return;
        void backend.writeTerminal(threadId, data, activeTermId).catch(report);
      });

      const resumeKey = `${environmentId ?? ""}\0${threadId}\0${activeTermId}`;
      const priorResume = terminalResumeState.get(resumeKey);
      const attachOptions =
        priorResume && priorResume.sequence !== undefined
          ? {
              afterSequence: priorResume.sequence,
              ...(priorResume.sessionGeneration !== undefined
                ? { sessionGeneration: priorResume.sessionGeneration }
                : {}),
              resume: true,
            }
          : undefined;

      const unsub = backend.attachTerminal(
        threadId,
        cwd,
        term.cols,
        term.rows,
        (ev) => {
          if (disposed) return;
          if (ev.sequence !== undefined || ev.sessionGeneration !== undefined) {
            const currentResume = terminalResumeState.get(resumeKey) ?? {};
            terminalResumeState.set(resumeKey, {
              sequence: ev.sequence ?? currentResume.sequence,
              sessionGeneration: ev.sessionGeneration ?? currentResume.sessionGeneration,
            });
          }
          if (ev.type === "snapshot" && ev.data) {
            terminalEnded = false;
            term.write(ev.data);
          } else if (ev.type === "output" && ev.data) term.write(ev.data);
          else if (ev.type === "restarted") {
            terminalEnded = false;
            term.reset();
            if (ev.data) term.write(ev.data);
          } else if (ev.type === "closed") {
            terminalEnded = true;
            terminalResumeState.delete(resumeKey);
            term.writeln("\r\n\x1b[90m[terminal closed]\x1b[0m");
          } else if (ev.type === "cleared") term.clear();
          else if (ev.type === "exited") {
            terminalEnded = true;
            terminalResumeState.delete(resumeKey);
            term.writeln(`\r\n\x1b[90m[process exited ${ev.exitCode ?? 0}]\x1b[0m`);
          } else if (ev.type === "error") term.writeln(`\r\n\x1b[31m[terminal error: ${sanitizeTerminalText(String(ev.message ?? ""))}]\x1b[0m`);
        },
        activeTermId,
        attachOptions,
      );

      let lastCols = term.cols;
      let lastRows = term.rows;
      const observer = new ResizeObserver(() => {
        if (host.clientWidth === 0 || host.clientHeight === 0) return;
        try {
          fit.fit();
          if (term.cols === lastCols && term.rows === lastRows) return;
          lastCols = term.cols;
          lastRows = term.rows;
          void backend.resizeTerminal(threadId, term.cols, term.rows, activeTermId).catch(report);
        } catch {}
      });
      observer.observe(host);

      cleanup = () => {
        cancelAnimationFrame(focusRaf);
        unsubTheme();
        if (host.contains(document.activeElement)) leave();
        host.removeEventListener("focusin", enter);
        host.removeEventListener("focusout", release);
        observer.disconnect();
        linkProvider.dispose();
        onDataSub.dispose();
        unsub();
        if (termRef.current === term) termRef.current = null;
        term.dispose();
      };
    })().catch((err) => {
      if (!disposed) report(err);
    });

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [ready, open, tab, threadId, cwd, activeTermId, backend]);

  React.useLayoutEffect(() => {
    const requested = focusTerminalNonce !== lastConsumedTerminalNonceRef.current;
    lastConsumedTerminalNonceRef.current = focusTerminalNonce;
    if (!open || !active || tab !== "terminal" || workspaceStore.getState().activeModal) return;
    if (requested && activeRegion !== "terminal") {
      workspaceStore.setActiveRegion("terminal");
    } else if (canFocusTerminal()) {
      termRef.current?.focus();
    } else if (activeRegion === "terminal-sessions" && focusRequest?.region === "terminal-sessions") {
      sessionsRef.current?.focus({ preventScroll: true });
    }
  }, [open, active, tab, activeRegion, focusRequest, focusTerminalNonce]);

  if (!open) return null;
  return (
    <aside
      ref={drawer}
      data-pane="inspector"
      data-multi-pane="true"
      data-active={active ? "true" : "false"}
      data-region={region ?? defaultRegion("inspector", tab)}
      data-edge-hit={edgeHit}
      onClick={() => workspaceStore.setActivePane("inspector")}
      className={`${overlay ? "absolute inset-y-0 z-30 shadow-2xl right-0 w-[min(92vw,440px)]" : "w-[320px] xl:w-[440px] max-w-[48vw]"} shrink-0 flex flex-col bg-[var(--bg-panel)] border-l transition-colors ${
        active ? "border-l-[var(--border-focus)]" : "border-l-[var(--border)]"
      }`}
    >
      {/* Inspector Tab Bar — 52px T3 Code Desktop titleBarOverlay aligned with right close-button inset */}
      <div className="h-[52px] px-2 flex items-center gap-1 border-b border-[var(--border)] bg-[var(--bg-sidebar)] shrink-0 vi-drag-region vi-desktop-right-inset">
        <div className="flex items-center gap-1 min-w-0 overflow-x-auto vi-no-drag">
          {(
            [
              { id: "diff", label: "Diff", icon: FileDiff },
              { id: "files", label: "Files", icon: FolderTree },
              { id: "browser", label: "Browser", icon: Globe },
              { id: "terminal", label: "Terminal", icon: TerminalIcon },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.setActivePane("inspector");
                workspaceStore.setInspectorTab(id);
              }}
              className={`inline-flex items-center gap-1 shrink-0 whitespace-nowrap px-1.5 xl:px-2 py-1 rounded font-mono text-[11px] cursor-pointer transition-colors ${
                tab === id
                  ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              <Icon className="hidden xl:block w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="ml-auto shrink-0 flex items-center gap-1">
          {tab === "diff" && (
            <button
              type="button"
              title="Refresh Diff"
              onClick={(e) => {
                e.stopPropagation();
                setRevision((r) => r + 1);
              }}
              className="shrink-0 p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          )}
          <button
            type="button"
            title="Close Inspector (q)"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.toggleInspector();
            }}
            className="shrink-0 p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--red)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {tab === "diff" && (
        <DiffPanel
          key={key + cwd}
          {...{ cwd, threadId, cursor, revision, setLoading, navigationRef, region, hasPendingChord }}
          refresh={refreshDiff}
        />
      )}
      {tab === "files" && (
        <FilesPanel
          key={key + cwd}
          {...{ cwd, threadId, cursor, fileToOpen, filesMode, grepQuery, navigationRef, region, focusRequest, hasPendingChord }}
        />
      )}
      {browserMounted && (
        <div className={tab === "browser" ? "flex-1 min-h-0 flex flex-col overflow-hidden" : "hidden"}>
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-xs font-mono text-[var(--text-muted)]">
                Loading browser…
              </div>
            }
          >
            <LazyBrowserPane
              threadId={threadId}
              environmentId={environmentId}
              pendingUrl={browserPendingUrl}
              hasPendingChord={hasPendingChord}
              onConsumePendingUrl={() => workspaceStore.consumeBrowserPendingUrl()}
              active={open && active && tab === "browser"}
            />
          </Suspense>
        </div>
      )}
      {tab === "terminal" && (
        <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg-status)]">
          <div className="px-3 py-1 border-b border-[var(--border)] bg-[var(--bg-status)] text-[10px] font-mono text-[var(--text-muted)] flex items-center justify-between gap-2">
            <span className="truncate">{cwd}</span>
            <span className="shrink-0">i focus · Ctrl+h ← chat · Shift+Esc → NORMAL</span>
          </div>
          <div ref={sessionsRef} tabIndex={-1} data-inspector-region="terminal-sessions"
            className={"flex items-center gap-1 px-2 py-1 text-xs font-mono outline-none" + accent(region === "terminal-sessions")}>
            <div className="flex gap-1 overflow-x-auto">
              {session.ids.map((id) => (
                <div key={id} className="flex shrink-0">
                  <button
                    className={pill}
                    aria-pressed={activeTermId === id}
                    onClick={() => changeSession((current) => current.ids.includes(id) ? { ...current, active: id } : current)}
                  >
                    {session.summaries.get(id)?.label || id}
                  </button>
                  <button type="button" title={`Close ${id}`} onClick={() => void closeTerm(id)}>
                    ×
                  </button>
                </div>
              ))}
            </div>
            <button
              className={pill}
              disabled={!threadId || !ready}
              title="New terminal"
              onClick={() => changeSession(newTerminal)}
            >
              +
            </button>
            <button
              className={pill}
              disabled={!threadId || !activeTermId}
              onClick={() => threadId && void backend?.clearTerminal(threadId, activeTermId).catch(report)}
            >
              Clear
            </button>
          </div>
          {session.ids.length === 0 && ready ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 p-4 text-xs font-mono text-[var(--text-muted)]">
              <span>No active terminals</span>
              <button
                type="button"
                className={pill}
                disabled={!threadId}
                onClick={() => changeSession(newTerminal)}
              >
                + New terminal
              </button>
            </div>
          ) : (
            <div ref={termHostRef} data-inspector-region="terminal"
              className={"flex-1 min-h-0 w-full overflow-hidden" + accent(region === "terminal")} />
          )}
        </div>
      )}

      <div className="px-2.5 py-1 border-t border-[var(--border)] bg-[var(--bg-sidebar)] text-[10px] font-mono text-[var(--text-muted)] flex items-center justify-between">
        <span>Tab switch · j/k move · q close</span>
        <span>Ctrl+h ← pane</span>
      </div>
    </aside>
  );
});

function canFocusTerminal() {
  const state = workspaceStore.getState();
  return state.inspectorOpen && state.inspectorTab === "terminal" && state.activePane === "inspector" &&
    state.activeRegion === "terminal" && !state.activeModal && state.vimMode !== "COMMAND" && state.vimMode !== "SEARCH";
}

function selectRegion(region: PaneRegion) {
  workspaceStore.setActivePane("inspector");
  workspaceStore.setActiveRegion(region);
}

function accent(selected: boolean) {
  return selected ? " ring-1 ring-inset ring-[var(--accent)]/50" : "";
}

function handlePreview(action: VimAction, viewer: HTMLElement | null) {
  if (action.type === "mode.normal") workspaceStore.focusDirection("up");
  else if (action.type === "cursor.move") viewer?.scrollBy({ top: action.delta * 54, behavior: "smooth" });
  else if (action.type === "cursor.top" || action.type === "cursor.bottom") {
    viewer?.scrollTo({ top: action.type === "cursor.top" ? 0 : viewer.scrollHeight, behavior: "smooth" });
  } else return false;
  return true;
}

interface Session {
  ids: string[];
  active: string;
  next: number;
  summaries: Map<string, TerminalSummaryInfo>;
}
const emptySession: Session = { ids: [], active: "", next: 1, summaries: new Map() };

function newTerminal(session: Session): Session {
  let next = session.next;
  while (session.ids.includes(`term-${next}`)) next++;
  const active = `term-${next}`;
  return { ...session, ids: [...session.ids, active], active, next: next + 1 };
}

function removeTerminal(prev: Record<string, Session>, key: string, id: string) {
  const current = prev[key];
  if (!current?.ids.includes(id)) return prev;
  const ids = current.ids.filter((t) => t !== id);
  const summaries = new Map(current.summaries);
  summaries.delete(id);
  const active = current.active === id ? ids.at(-1) ?? "" : current.active;
  return { ...prev, [key]: { ...current, ids, summaries, active } };
}
const pill =
  "rounded py-1 px-1.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent)] disabled:opacity-40 cursor-pointer";
const field =
  "w-full px-2 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] focus:border-[var(--border-focus)] outline-none";
const inputProps = {
  onFocus: () => workspaceStore.setVimMode("INSERT"),
  onBlur: () => workspaceStore.setVimMode("NORMAL"),
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      e.currentTarget.blur();
    }
  },
  className: field,
};
function sanitizeTerminalText(text: string): string {
  return text
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

function report(error: unknown) {
  workspaceStore.pushToast(String(error), "error");
}

type DiffPanelSource = "working-tree" | "branch-range" | "commits" | "full-thread" | "turn";

function scopeToSource(scope: DiffScope): DiffPanelSource {
  return scope === "branch" ? "branch-range" : scope;
}

function sourceToScope(source: DiffPanelSource): DiffScope | null {
  if (source === "commits") return null;
  return source === "branch-range" ? "branch" : source;
}

function DiffPanel({
  navigationRef,
  region,
  hasPendingChord = false,
  cwd,
  threadId,
  cursor,
  revision,
  setLoading,
  refresh,
}: Pick<InspectorDrawerProps, "navigationRef" | "cwd" | "threadId" | "cursor" | "hasPendingChord"> & {
  region?: PaneRegion;
  revision: number;
  setLoading: (v: boolean) => void;
  refresh: () => void;
}) {
  const backend = workspaceStore.getBackend();
  const diffPrefs = useSyncExternalStore(subscribeDiffPanelState, getDiffPanelState);
  const threadComments = useSyncExternalStore(
    subscribeReviewComments,
    () => (threadId ? getReviewComments(threadId) : EMPTY_REVIEW_COMMENTS),
  );
  const totalTurns = useWorkspaceSelector((s) => {
    if (!threadId) return 0;
    const proj = s.projections[threadId];
    if (!proj) return 0;
    const checkpointCount = proj.checkpoints?.length ?? 0;
    const runCount = (proj.runs ?? []).filter((r) => r.status !== "queued" && r.status !== "rolled_back").length;
    return Math.max(checkpointCount, runCount);
  });
  const canThreadDiff = Boolean(threadId && backend?.getFullThreadDiff && backend?.getTurnDiff);
  const [status, setStatus] = useState<VcsStatusInfo | null>(null);
  const [diff, setDiff] = useState<DiffPreviewData | null>(null);
  const [source, setSource] = useState<DiffPanelSource>(() => {
    if (!threadId) return "working-tree";
    const saved = scopeToSource(getThreadDiffScope(threadId));
    if ((saved === "full-thread" || saved === "turn") && !canThreadDiff) return "working-tree";
    return saved;
  });
  const [commits, setCommits] = useState<readonly BranchCommitInfo[]>([]);
  const [sha, setSha] = useState("");
  const [message, setMessage] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showAllDiffLines, setShowAllDiffLines] = useState(false);
  const [commentTarget, setCommentTarget] = useState<InlineCommentTarget | null>(null);
  const stats = useRef<HTMLDivElement>(null);
  const viewer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (threadId && totalTurns > 0) {
      reconcileTurnSelection(threadId, totalTurns);
    }
  }, [threadId, totalTurns]);

  const turnSelection = useMemo(() => {
    if (!threadId || totalTurns <= 0) return { from: 0, to: 1 };
    const saved = getTurnSelection(threadId);
    if (saved) {
      const from = Math.min(Math.max(0, saved.from), Math.max(0, totalTurns - 1));
      const to = Math.min(Math.max(from + 1, saved.to), totalTurns);
      return { from, to };
    }
    return { from: Math.max(0, totalTurns - 1), to: totalTurns };
  }, [threadId, totalTurns, diffPrefs.turnSelectionByThread]);

  const selectSource = useCallback(
    (next: DiffPanelSource) => {
      setSource(next);
      setSha("");
      setCommentTarget(null);
      workspaceStore.setInspectorCursor(0);
      const scope = sourceToScope(next);
      if (threadId && scope) setThreadDiffScope(threadId, scope);
    },
    [threadId],
  );

  useEffect(() => {
    if (!backend) return;
    let alive = true;
    let pending = false;
    async function poll() {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const result = await backend!.getVcsStatus(cwd);
        if (alive) setStatus(result);
      } catch {
        if (alive) setStatus(null);
      } finally {
        pending = false;
      }
    }
    void poll();
    const timer = setInterval(poll, 5000);
    document.addEventListener("visibilitychange", poll);
    let previous = workspaceStore.getState().activeModal;
    const unsubscribe = workspaceStore.subscribe(() => {
      const next = workspaceStore.getState().activeModal;
      if (previous === "git-branch" && next === null) refresh();
      previous = next;
    });
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      unsubscribe();
    };
  }, [cwd, backend, revision, refresh]);
  useEffect(() => {
    if (!backend || source !== "commits") return;
    let alive = true;
    setCommits([]);
    backend
      .getBranchCommits(cwd)
      .then((items) => {
        if (alive) {
          setCommits(items);
          setSha((prev) => (items.some((c) => c.sha === prev) ? prev : (items[0]?.sha ?? "")));
        }
      })
      .catch((err) => {
        if (alive) report(err);
      });
    return () => {
      alive = false;
    };
  }, [source, cwd, backend, revision]);
  useEffect(() => {
    setError("");
    setDiff(null);
    if (!backend || (source === "commits" && !sha)) return;
    if ((source === "full-thread" || source === "turn") && (!threadId || totalTurns <= 0)) {
      setDiff({ title: source === "full-thread" ? "Full Thread" : "Turn Diff", diff: "", files: [] });
      return;
    }
    let alive = true;
    setLoading(true);
    const request: Promise<DiffPreviewData> =
      source === "full-thread" && threadId && backend.getFullThreadDiff
        ? backend
            .getFullThreadDiff(threadId, totalTurns, diffPrefs.ignoreWhitespace)
            .then((td) => parseTurnDiffToPreview(td, `Full thread (turns 0–${totalTurns})`))
        : source === "turn" && threadId && backend.getTurnDiff
          ? backend
              .getTurnDiff(threadId, turnSelection.from, turnSelection.to, diffPrefs.ignoreWhitespace)
              .then((td) => parseTurnDiffToPreview(td, `Turns ${turnSelection.from}→${turnSelection.to}`))
          : backend.getDiffPreview(cwd, {
              threadId: threadId ?? undefined,
              ...(source === "commits"
                ? { commitSha: sha }
                : { sourceKind: source === "branch-range" ? "branch-range" : "working-tree" }),
            });
    request
      .then((data) => {
        if (alive) setDiff(data);
      })
      .catch((err) => {
        if (alive) setError(String(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
      setLoading(false);
    };
  }, [
    source,
    sha,
    threadId,
    totalTurns,
    turnSelection.from,
    turnSelection.to,
    diffPrefs.ignoreWhitespace,
    backend,
    cwd,
    revision,
    setLoading,
  ]);
  async function run(action: "pull" | "commit" | "commit_push" | "commit_push_pr") {
    if (!backend || busy) return;
    setBusy(true);
    try {
      if (action === "pull") {
        await backend.gitPull(cwd);
        workspaceStore.pushToast("Pulled latest changes", "success");
      } else {
        const summary = await backend.gitRunAction(cwd, action, message.trim() || undefined, threadId ?? undefined);
        setMessage("");
        setExpanded(false);
        workspaceStore.pushToast(summary || `Completed ${action.replaceAll("_", " + ")}`, "success");
      }
      refresh();
    } catch (err) {
      report(err);
    } finally {
      setBusy(false);
    }
  }
  function jump(i: number) {
    stats.current?.children[i]?.scrollIntoView({ block: "nearest" });
    viewer.current?.querySelector<HTMLElement>(`[data-stat="${i}"]`)?.scrollIntoView({ block: "start" });
  }
  const allDiffFiles = useMemo(() => (Array.isArray(diff?.files) ? diff.files : []), [diff]);
  const hiddenTestCount = useMemo(
    () => (diffPrefs.hideTestFiles ? allDiffFiles.filter((f) => isTestFilePath(f.path)).length : 0),
    [allDiffFiles, diffPrefs.hideTestFiles],
  );
  const diffFiles = useMemo(
    () => (diffPrefs.hideTestFiles ? allDiffFiles.filter((f) => !isTestFilePath(f.path)) : allDiffFiles),
    [allDiffFiles, diffPrefs.hideTestFiles],
  );
  const rawDiffText = typeof diff?.diff === "string" ? diff.diff : "";
  const diffText = useMemo(() => {
    if (!rawDiffText) return "";
    if (!diffPrefs.hideTestFiles || hiddenTestCount === 0) return rawDiffText;
    return filterUnifiedDiffByPaths(rawDiffText, new Set(diffFiles.map((f) => f.path)));
  }, [rawDiffText, diffPrefs.hideTestFiles, hiddenTestCount, diffFiles]);
  const diffLines = useMemo(() => (diffText ? diffText.split("\n") : []), [diffText]);
  const patch = useMemo(() => indexDiff(diffLines, diffFiles), [diffLines, diffFiles]);
  const annotatedLines = useMemo(() => annotateDiffLines(diffLines, diffFiles), [diffLines, diffFiles]);
  const maxDiffIdx = Math.max(0, (diffFiles.length || 1) - 1);
  const clampedDiffCursor = Math.min(cursor, maxDiffIdx);
  const commentsByFile = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of threadComments) {
      map.set(c.filePath, (map.get(c.filePath) ?? 0) + 1);
    }
    return map;
  }, [threadComments]);
  const commentsByDiffLine = useMemo(() => {
    const map = new Map<string, DraftReviewComment[]>();
    for (const c of threadComments) {
      const side = c.side ?? "new";
      const k = `${c.filePath}\0${side}\0${c.endLine}`;
      const list = map.get(k);
      if (list) list.push(c);
      else map.set(k, [c]);
    }
    return map;
  }, [threadComments]);

  const buildDiffSnippet = useCallback(
    (lineIndex: number) => {
      const start = Math.max(0, lineIndex - 2);
      const end = Math.min(diffLines.length, lineIndex + 3);
      return diffLines.slice(start, end).join("\n");
    },
    [diffLines],
  );

  const openDiffCommentForLine = useCallback(
    (line: AnnotatedDiffLine) => {
      if (!threadId || !line.filePath) return;
      const side: ReviewCommentSide = line.kind === "del" ? "old" : "new";
      const lineNo = side === "old" ? line.oldLine : line.newLine;
      if (lineNo === undefined) return;
      setCommentTarget({
        filePath: line.filePath,
        line: lineNo,
        side,
        diffSnippet: buildDiffSnippet(line.index),
      });
    },
    [threadId, buildDiffSnippet],
  );

  useEffect(() => {
    setShowAllDiffLines(false);
    setCommentTarget(null);
  }, [diff]);
  useEffect(() => {
    if (diffFiles.length > 0 && cursor > maxDiffIdx) {
      workspaceStore.setInspectorCursor(maxDiffIdx);
    }
  }, [diffFiles.length, cursor, maxDiffIdx]);
  const [hunk, setHunk] = useState<number | null>(null);
  useEffect(() => setHunk(null), [diff]);
  React.useLayoutEffect(() => {
    if (!diff) return;
    if (hunk === null) {
      if ((patch.fileStarts.get(clampedDiffCursor) ?? 0) >= DIFF_LINE_CAP && !showAllDiffLines) setShowAllDiffLines(true);
      else jump(clampedDiffCursor);
    }
    else {
      stats.current?.children[clampedDiffCursor]?.scrollIntoView({ block: "nearest" });
      viewer.current?.querySelector(`[data-hunk="${hunk}"]`)?.scrollIntoView({ block: "start" });
    }
  }, [diff, patch, clampedDiffCursor, hunk, showAllDiffLines]);

  useEffect(() => {
    if (!region) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasPendingChord || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const st = workspaceStore.getState();
      if (st.activeModal || st.vimMode !== "NORMAL" || isEditableEventTarget(e.target)) return;
      if (e.key === "d") {
        e.preventDefault();
        e.stopPropagation();
        const nextMode = toggleDiffViewMode();
        workspaceStore.pushToast(`Diff view: ${nextMode}`);
      } else if (e.key === "c" && region === "diff-preview" && threadId) {
        const activeFile = diffFiles[clampedDiffCursor]?.path;
        if (!activeFile) return;
        const startIdx = hunk ?? patch.fileStarts.get(clampedDiffCursor) ?? 0;
        const candidate =
          annotatedLines.slice(startIdx).find((l) => l.filePath === activeFile && (l.newLine !== undefined || l.oldLine !== undefined)) ??
          annotatedLines.find((l) => l.filePath === activeFile && (l.newLine !== undefined || l.oldLine !== undefined));
        if (!candidate) return;
        e.preventDefault();
        e.stopPropagation();
        openDiffCommentForLine(candidate);
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [region, hasPendingChord, threadId, diffFiles, clampedDiffCursor, hunk, patch, annotatedLines, openDiffCommentForLine]);

  React.useImperativeHandle(navigationRef, () => ({
    handle(action) {
      if (region === "diff-preview" && handlePreview(action, viewer.current)) return true;
      const index = listMotion(action, clampedDiffCursor, maxDiffIdx);
      if (index !== null || action.type === "fold.toggle") {
        setHunk(null);
        const target = index ?? clampedDiffCursor;
        workspaceStore.setInspectorCursor(target);
        if (target === clampedDiffCursor) jump(target);
        if (action.type === "fold.toggle") workspaceStore.focusPane("inspector", "diff-preview");
        return true;
      }
      if (action.type !== "cursor.jumpSection" || action.kind !== "hunk") return false;
      const anchor = hunk ?? patch.fileStarts.get(clampedDiffCursor) ?? -1;
      const target = nextMatch(patch.hunks, anchor, action.direction, action.count);
      if (target < 0) workspaceStore.pushToast("No diff hunks");
      else {
        if (target >= DIFF_LINE_CAP) setShowAllDiffLines(true);
        setHunk(target);
        workspaceStore.setInspectorCursor(Math.min(maxDiffIdx, patch.hunkFiles.get(target)!));
        if (target === hunk) viewer.current?.querySelector(`[data-hunk="${target}"]`)?.scrollIntoView({ block: "start" });
      }
      return true;
    },
  }));
  const diffCapped = !showAllDiffLines && annotatedLines.length > DIFF_LINE_CAP;
  const visibleAnnotated = diffCapped ? annotatedLines.slice(0, DIFF_LINE_CAP) : annotatedLines;
  const splitRows = useMemo(
    () => (diffPrefs.viewMode === "split" ? buildSplitDiffRows(visibleAnnotated) : []),
    [diffPrefs.viewMode, visibleAnnotated],
  );
  const submitDiffComment = useCallback(
    (body: string) => {
      if (!threadId || !commentTarget) return;
      addReviewComment({
        threadId,
        filePath: commentTarget.filePath,
        startLine: commentTarget.line,
        endLine: commentTarget.line,
        side: commentTarget.side,
        body,
        diffSnippet: commentTarget.diffSnippet,
        fenceLanguage: guessFenceLanguage(commentTarget.filePath),
      });
      setCommentTarget(null);
      workspaceStore.pushToast("Added review comment to composer", "success");
      viewer.current?.focus({ preventScroll: true });
    },
    [threadId, commentTarget],
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col font-mono text-[11px]">
      <div className="p-2 border-b border-[var(--border)] space-y-1">
        <div className="flex items-center gap-1">
          <button
            className={pill + " truncate"}
            title="Switch branch"
            onClick={() => workspaceStore.setActiveModal("git-branch")}
          >
            {status?.branch ?? "Branch"}
          </button>
          {status && (
            <span className="shrink-0 text-[var(--text-muted)]">
              ↑{status.ahead} ↓{status.behind} · {status.changedFilesCount} dirty
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button className={pill} disabled={busy} onClick={() => void run("pull")}>
            Pull
          </button>
          <button className={pill} aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
            Commit / Push {expanded ? "▴" : "▾"}
          </button>
        </div>
        {expanded && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run("commit");
            }}
          >
            <input
              {...inputProps}
              autoFocus
              placeholder="Commit message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            {(["commit", "commit_push", "commit_push_pr"] as const).map((action, i) => (
              <button
                key={action}
                type="button"
                disabled={busy}
                className={pill}
                onClick={() => void run(action)}
              >
                {["Commit", "Commit + Push", "Commit + Push + PR"][i]}
              </button>
            ))}
          </form>
        )}
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              ["working-tree", "Working Tree"],
              ["branch-range", "Branch"],
              ["commits", "Commits"],
              ...(canThreadDiff ? ([["full-thread", "Full Thread"], ["turn", "Turn"]] as const) : []),
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              className={pill}
              aria-pressed={kind === source}
              onClick={() => {
                if (kind !== source) selectSource(kind);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1 pt-0.5 border-t border-[var(--border)]/50">
          <button
            type="button"
            className={pill}
            aria-pressed={diffPrefs.viewMode === "split"}
            title="Toggle Unified / Split diff (d)"
            onClick={() => toggleDiffViewMode()}
          >
            {diffPrefs.viewMode === "split" ? "Split" : "Unified"}
          </button>
          <button
            type="button"
            className={pill}
            aria-pressed={diffPrefs.hideTestFiles}
            title="Hide test files"
            onClick={() => toggleHideTestFiles()}
          >
            Hide tests{hiddenTestCount > 0 ? ` (${hiddenTestCount})` : ""}
          </button>
          {canThreadDiff && (source === "full-thread" || source === "turn") && (
            <button
              type="button"
              className={pill}
              aria-pressed={diffPrefs.ignoreWhitespace}
              title="Ignore whitespace changes"
              onClick={() => toggleIgnoreWhitespace()}
            >
              Ignore ws
            </button>
          )}
        </div>
        {source === "turn" && threadId && (
          <div className="flex items-center gap-1 text-[10px] text-[var(--text-secondary)]">
            {totalTurns > 0 ? (
              <>
                <button
                  type="button"
                  className={pill}
                  disabled={turnSelection.from <= 0}
                  title="Previous turn"
                  onClick={() => {
                    const nextFrom = Math.max(0, turnSelection.from - 1);
                    setTurnSelection(threadId, { from: nextFrom, to: Math.max(nextFrom + 1, turnSelection.to - 1) });
                  }}
                >
                  ◀
                </button>
                <span className="text-[var(--text-muted)]">Turns</span>
                <select
                  aria-label="From turn"
                  value={turnSelection.from}
                  onChange={(e) => {
                    const nextFrom = Number(e.target.value);
                    setTurnSelection(threadId, { from: nextFrom, to: Math.max(nextFrom + 1, turnSelection.to) });
                  }}
                  className="bg-[var(--bg-elevated)] border border-[var(--border)] rounded px-1 py-0.5 text-[10px]"
                >
                  {Array.from({ length: totalTurns }, (_, idx) => (
                    <option key={idx} value={idx}>
                      {idx}
                    </option>
                  ))}
                </select>
                <span>→</span>
                <select
                  aria-label="To turn"
                  value={turnSelection.to}
                  onChange={(e) => {
                    const nextTo = Number(e.target.value);
                    setTurnSelection(threadId, { from: Math.min(turnSelection.from, nextTo - 1), to: nextTo });
                  }}
                  className="bg-[var(--bg-elevated)] border border-[var(--border)] rounded px-1 py-0.5 text-[10px]"
                >
                  {Array.from({ length: totalTurns }, (_, idx) => idx + 1)
                    .filter((t) => t > turnSelection.from)
                    .map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  className={pill}
                  disabled={turnSelection.to >= totalTurns}
                  title="Next turn"
                  onClick={() => {
                    const nextTo = Math.min(totalTurns, turnSelection.to + 1);
                    setTurnSelection(threadId, { from: Math.min(turnSelection.from + 1, nextTo - 1), to: nextTo });
                  }}
                >
                  ▶
                </button>
              </>
            ) : (
              <span className="text-[var(--text-muted)]">No turns recorded yet</span>
            )}
          </div>
        )}
        {source === "commits" && (
          <div className="max-h-24 overflow-auto">
            {commits.map((c) => (
              <button
                className={pill + " block truncate w-full text-left"}
                key={c.sha}
                title={c.sha}
                aria-pressed={sha === c.sha}
                onClick={() => {
                  setSha(c.sha);
                  workspaceStore.setInspectorCursor(0);
                }}
              >
                {(c.sha ?? "").slice(0, 8)} {c.subject}
              </button>
            ))}
          </div>
        )}
      </div>
      <div ref={stats} tabIndex={-1} data-inspector-region="diff-list" onClick={() => selectRegion("diff-list")}
        className={"max-h-32 overflow-auto p-1 outline-none" + accent(region === "diff-list")}>
        {diffFiles.map((f, i) => {
          const commentCount = commentsByFile.get(f.path) ?? 0;
          return (
            <button
              key={f.path}
              aria-pressed={clampedDiffCursor === i}
              className={pill + " flex w-full items-center gap-2"}
              onClick={() => {
                setHunk(null);
                workspaceStore.setInspectorCursor(i);
                jump(i);
              }}
            >
              <span className="truncate">{f.path}</span>
              {commentCount > 0 && (
                <span
                  title={`${commentCount} review comment${commentCount === 1 ? "" : "s"}`}
                  className="shrink-0 px-1 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px]"
                >
                  {commentCount}
                </span>
              )}
              <span className="ml-auto text-[var(--green)]">+{f.additions}</span>
              <span className="text-[var(--red)]">-{f.deletions}</span>
            </button>
          );
        })}
      </div>
      <div
        ref={viewer}
        tabIndex={-1}
        data-scroll-pane="inspector"
        data-inspector-region="diff-preview"
        onClick={() => selectRegion("diff-preview")}
        className={"flex-1 overflow-auto outline-none bg-[var(--bg-status)] p-2 whitespace-pre leading-relaxed" + accent(region === "diff-preview")}
      >
        {error ||
          (diff
            ? diffLines.length > 0
              ? (
                <>
                  {diffPrefs.viewMode === "split" ? (
                    splitRows.map((row) => {
                      if (row.kind === "single") {
                        const line = row.line;
                        const index = patch.headers.get(line.index);
                        if (index !== undefined) {
                          return (
                            <button
                              key={line.index}
                              data-stat={index}
                              className="block font-bold text-[var(--accent)] hover:underline"
                              onClick={() => {
                                setHunk(null);
                                workspaceStore.setInspectorCursor(index);
                                jump(index);
                              }}
                            >
                              {line.raw}
                            </button>
                          );
                        }
                        return (
                          <div
                            key={line.index}
                            data-hunk={line.kind === "hunk" ? line.index : undefined}
                            className={
                              line.kind === "hunk"
                                ? "text-[var(--purple)]" + (line.index === hunk ? " bg-[var(--accent-soft)]" : "")
                                : "text-[var(--text-muted)]"
                            }
                          >
                            {line.raw || " "}
                          </div>
                        );
                      }
                      const left = row.left;
                      const right = row.right;
                      const leftKey =
                        left?.filePath && left.oldLine !== undefined
                          ? `${left.filePath}\0old\0${left.oldLine}`
                          : null;
                      const rightKey =
                        right?.filePath && right.newLine !== undefined
                          ? `${right.filePath}\0new\0${right.newLine}`
                          : null;
                      const rowComments = [
                        ...(leftKey ? (commentsByDiffLine.get(leftKey) ?? []) : []),
                        ...(rightKey ? (commentsByDiffLine.get(rightKey) ?? []) : []),
                      ];
                      const showComposer =
                        commentTarget &&
                        ((left &&
                          commentTarget.side === "old" &&
                          commentTarget.filePath === left.filePath &&
                          commentTarget.line === left.oldLine) ||
                          (right &&
                            commentTarget.side !== "old" &&
                            commentTarget.filePath === right.filePath &&
                            commentTarget.line === right.newLine));
                      return (
                        <React.Fragment key={row.key}>
                          <div className="grid grid-cols-2 gap-1 min-w-[480px]">
                            <div
                              className={
                                "group flex items-start min-w-0 overflow-hidden " +
                                (left?.kind === "del"
                                  ? "text-[var(--red)] bg-[var(--red-soft)]"
                                  : "text-[var(--text-secondary)]")
                              }
                            >
                              {threadId && left?.filePath && left.oldLine !== undefined && (
                                <button
                                  type="button"
                                  title="Add review comment"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openDiffCommentForLine(left);
                                  }}
                                  className="shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100 px-0.5 text-[var(--accent)] cursor-pointer"
                                >
                                  +
                                </button>
                              )}
                              <span className="select-none shrink-0 w-7 text-right mr-1.5 text-[var(--text-muted)]">
                                {left?.oldLine ?? ""}
                              </span>
                              <span className="min-w-0 truncate">{left?.raw ?? " "}</span>
                            </div>
                            <div
                              className={
                                "group flex items-start min-w-0 overflow-hidden " +
                                (right?.kind === "add"
                                  ? "text-[var(--green)] bg-[var(--green-soft)]"
                                  : "text-[var(--text-secondary)]")
                              }
                            >
                              {threadId && right?.filePath && right.newLine !== undefined && (
                                <button
                                  type="button"
                                  title="Add review comment"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openDiffCommentForLine(right);
                                  }}
                                  className="shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100 px-0.5 text-[var(--accent)] cursor-pointer"
                                >
                                  +
                                </button>
                              )}
                              <span className="select-none shrink-0 w-7 text-right mr-1.5 text-[var(--text-muted)]">
                                {right?.newLine ?? ""}
                              </span>
                              <span className="min-w-0 truncate">{right?.raw ?? " "}</span>
                            </div>
                          </div>
                          {threadId && rowComments.length > 0 && (
                            <InlineCommentList comments={rowComments} threadId={threadId} />
                          )}
                          {showComposer && commentTarget && (
                            <InlineCommentComposer
                              target={commentTarget}
                              onSubmit={submitDiffComment}
                              onCancel={() => {
                                setCommentTarget(null);
                                viewer.current?.focus({ preventScroll: true });
                              }}
                            />
                          )}
                        </React.Fragment>
                      );
                    })
                  ) : (
                    visibleAnnotated.map((line) => {
                      const index = patch.headers.get(line.index);
                      if (index !== undefined) {
                        return (
                          <button
                            key={line.index}
                            data-stat={index}
                            className="block font-bold text-[var(--accent)] hover:underline"
                            onClick={() => {
                              setHunk(null);
                              workspaceStore.setInspectorCursor(index);
                              jump(index);
                            }}
                          >
                            {line.raw}
                          </button>
                        );
                      }
                      const side: ReviewCommentSide = line.kind === "del" ? "old" : "new";
                      const lineNo = side === "old" ? line.oldLine : line.newLine;
                      const commentable = Boolean(
                        threadId &&
                          line.filePath &&
                          lineNo !== undefined &&
                          (line.kind === "add" || line.kind === "del" || line.kind === "ctx"),
                      );
                      const lineComments =
                        line.filePath && lineNo !== undefined
                          ? (commentsByDiffLine.get(`${line.filePath}\0${side}\0${lineNo}`) ?? EMPTY_REVIEW_COMMENTS)
                          : EMPTY_REVIEW_COMMENTS;
                      const isCommenting =
                        commentable &&
                        commentTarget !== null &&
                        commentTarget.filePath === line.filePath &&
                        commentTarget.line === lineNo &&
                        (commentTarget.side ?? "new") === side;
                      return (
                        <React.Fragment key={line.index}>
                          <div
                            data-hunk={line.kind === "hunk" ? line.index : undefined}
                            className={
                              "group flex items-start " +
                              (line.kind === "hunk"
                                ? "text-[var(--purple)]" + (line.index === hunk ? " bg-[var(--accent-soft)]" : "")
                                : line.kind === "add"
                                  ? "text-[var(--green)] bg-[var(--green-soft)]"
                                  : line.kind === "del"
                                    ? "text-[var(--red)] bg-[var(--red-soft)]"
                                    : "text-[var(--text-secondary)]")
                            }
                          >
                            {commentable ? (
                              <button
                                type="button"
                                title="Add review comment (c)"
                                aria-label={`Comment on ${line.filePath} line ${lineNo}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openDiffCommentForLine(line);
                                }}
                                className="select-none shrink-0 w-4 text-center opacity-0 group-hover:opacity-100 focus:opacity-100 text-[var(--accent)] hover:bg-[var(--accent-soft)] rounded cursor-pointer"
                              >
                                +
                              </button>
                            ) : (
                              <span className="select-none shrink-0 w-4" />
                            )}
                            <span>{line.raw || " "}</span>
                          </div>
                          {threadId && lineComments.length > 0 && (
                            <InlineCommentList comments={lineComments} threadId={threadId} />
                          )}
                          {isCommenting && commentTarget && (
                            <InlineCommentComposer
                              target={commentTarget}
                              onSubmit={submitDiffComment}
                              onCancel={() => {
                                setCommentTarget(null);
                                viewer.current?.focus({ preventScroll: true });
                              }}
                            />
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                  {diffCapped && (
                    <button
                      type="button"
                      className={pill + " mt-2 border border-[var(--border)] bg-[var(--bg-elevated)]"}
                      onClick={() => setShowAllDiffLines(true)}
                    >
                      Show all {diffLines.length.toLocaleString()} lines
                    </button>
                  )}
                </>
              )
              : "No changes"
            : source === "commits" && !sha
              ? "Select a commit"
              : "Loading…")}
        {diff?.truncated && <div>Diff truncated</div>}
      </div>
    </div>
  );
}

type FileRow = { path: string; line?: number; text?: string; directory?: boolean };
interface FileContextMenuState {
  readonly row: FileRow;
  readonly rowIndex: number;
  readonly x: number;
  readonly y: number;
}

function FilesPanel({
  threadId,
  navigationRef,
  region,
  focusRequest,
  hasPendingChord = false,
  cwd,
  cursor,
  fileToOpen,
  filesMode,
  grepQuery,
}: Pick<InspectorDrawerProps, "navigationRef" | "cwd" | "threadId" | "cursor" | "fileToOpen" | "filesMode" | "grepQuery" | "hasPendingChord"> & {
  region?: PaneRegion;
  focusRequest: WorkspaceState["focusRequest"];
}) {
  const backend = workspaceStore.getBackend();
  const threadComments = useSyncExternalStore(
    subscribeReviewComments,
    () => (threadId ? getReviewComments(threadId) : EMPTY_REVIEW_COMMENTS),
  );
  const fileToOpenNonce = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().fileToOpenNonce,
  );
  const grep = filesMode === "grep";
  const [filter, setFilter] = useState("");
  const [folder, setFolder] = useState("");
  const query = grep ? grepQuery : filter;
  const [rows, setRows] = useState<readonly FileRow[]>([]);
  const [linked, setLinked] = useState<string | null>(grep ? null : fileToOpen);
  const [content, setContent] = useState<string | null>(null);
  const [showAllFileLines, setShowAllFileLines] = useState(false);
  const [commentTarget, setCommentTarget] = useState<InlineCommentTarget | null>(null);
  const [contextMenu, setContextMenu] = useState<FileContextMenuState | null>(null);
  const [menuIdx, setMenuIdx] = useState(0);
  const match = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const filterInput = useRef<HTMLInputElement>(null);
  const restoreFolder = useRef<string | null>(null);
  const code = useRef<HTMLDivElement>(null);
  const maxFileIdx = Math.max(0, rows.length - 1);
  const clampedCursor = Math.min(cursor, maxFileIdx);
  const selected = linked ? { path: linked, line: undefined } : rows[clampedCursor];
  const path = selected && !selected.directory ? selected.path : null;
  const media = path && mediaKind(path);
  const line = selected?.line;
  const lastCursor = useRef(clampedCursor);

  const absPathOf = useCallback(
    (relPath: string) => (relPath.startsWith("/") ? relPath : `${cwd.replace(/\/+$/, "")}/${relPath}`),
    [cwd],
  );

  const copyPath = useCallback((value: string, label: string) => {
    void navigator.clipboard
      ?.writeText(value)
      .then(() => workspaceStore.pushToast(`Copied ${label}: ${value}`, "success"))
      .catch(() => workspaceStore.pushToast(`Could not copy ${label}`, "error"));
  }, []);

  const referenceInComposer = useCallback(
    (relPath: string) => {
      if (!threadId) {
        workspaceStore.pushToast("Open a thread to reference files", "info");
        return;
      }
      workspaceStore.injectComposerDraft(threadId, `@${relPath} `);
      workspaceStore.pushToast(`Referenced @${relPath} in composer`, "success");
    },
    [threadId],
  );

  const openInEditor = useCallback(
    (relPath: string, opts?: { line?: number; reveal?: boolean }) => {
      if (!backend) return;
      void backend
        .openInEditor(
          absPathOf(relPath),
          undefined,
          opts ? { ...(opts.line ? { line: opts.line } : {}), ...(opts.reveal ? { reveal: true } : {}) } : undefined,
        )
        .catch(report);
    },
    [backend, absPathOf],
  );

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
    list.current?.focus({ preventScroll: true });
  }, []);

  const commentsByFile = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of threadComments) {
      map.set(c.filePath, (map.get(c.filePath) ?? 0) + 1);
    }
    return map;
  }, [threadComments]);

  const commentsForCurrentFile = useMemo(() => {
    const map = new Map<number, DraftReviewComment[]>();
    if (!path) return map;
    for (const c of threadComments) {
      if (c.filePath !== path) continue;
      const existing = map.get(c.endLine);
      if (existing) existing.push(c);
      else map.set(c.endLine, [c]);
    }
    return map;
  }, [threadComments, path]);

  React.useLayoutEffect(() => {
    const state = workspaceStore.getState();
    if (state.activePane === "inspector" && state.activeRegion === "files-filter" && !state.activeModal) {
      filterInput.current?.focus({ preventScroll: true });
    } else {
      filterInput.current?.blur();
    }
  }, [region, focusRequest, filesMode]);

  const openRow = useCallback(
    (index: number) => {
      const row = rows[index];
      if (!row) return;
      setLinked(null);
      if (row.directory) {
        selectRegion("files-list");
        setFilter("");
        setFolder(row.path);
      } else {
        selectRegion("files-preview");
        workspaceStore.setInspectorCursor(index);
        if (match.current) match.current.scrollIntoView({ block: "center" });
        else code.current?.scrollTo(0, 0);
      }
    },
    [rows],
  );
  function parentFolder() {
    if (grep) return;
    if (filter) setFilter("");
    else if (folder) {
      restoreFolder.current = folder;
      setFolder(folder.split("/").slice(0, -1).join("/"));
    }
  }
  React.useImperativeHandle(navigationRef, () => ({
    handle(action) {
      if (contextMenu) return true;
      if (region === "files-preview" && handlePreview(action, code.current)) return true;
      const index = listMotion(action, clampedCursor, maxFileIdx);
      if (index !== null) {
        setLinked(null);
        workspaceStore.setInspectorCursor(index);
      } else if (action.type === "fold.open" || action.type === "fold.toggle") openRow(clampedCursor);
      else if (action.type === "fold.close") parentFolder();
      else if (action.type === "mode.insert" || action.type === "mode.search") {
        filterInput.current?.focus();
        filterInput.current?.select();
      } else return false;
      return true;
    },
  }));
  useEffect(() => {
    if (rows.length > 0 && cursor > maxFileIdx) {
      workspaceStore.setInspectorCursor(maxFileIdx);
    }
  }, [rows.length, cursor, maxFileIdx]);
  const filterMountedRef = useRef(false);
  useEffect(() => {
    if (!filterMountedRef.current) {
      filterMountedRef.current = true;
      return;
    }
    lastCursor.current = 0;
    setLinked(null);
    workspaceStore.setInspectorCursor(0);
  }, [query, folder, grep]);
  useEffect(() => {
    if (!grep && fileToOpen) setLinked(fileToOpen);
  }, [fileToOpen, fileToOpenNonce, grep]);
  useEffect(() => {
    list.current?.children[clampedCursor]?.scrollIntoView({ block: "nearest" });
  }, [clampedCursor, rows]);
  useEffect(() => {
    if (lastCursor.current !== clampedCursor && rows.length > 0 && workspaceStore.getState().inspectorCursor === clampedCursor) setLinked(null);
    lastCursor.current = clampedCursor;
  }, [clampedCursor, rows.length]);
  useEffect(() => {
    if (!backend) return;
    let alive = true;
    setRows([]);
    const timer = setTimeout(
      async () => {
        try {
          const prefix = !query && folder ? folder + "/" : "";
          const results = grep
            ? await backend.searchContents(cwd, query)
            : (await backend.listFiles(prefix ? cwd + "/" + folder : cwd, query)).map((f) => ({
                path: prefix + f.path,
                directory: f.kind === "directory",
              }));
          if (alive) {
            setRows(results);
            if (restoreFolder.current) {
              const index = results.findIndex(r => r.path === restoreFolder.current);
              restoreFolder.current = null;
              if (index >= 0) workspaceStore.setInspectorCursor(index);
            }
          }
        } catch (err) {
          if (alive) report(err);
        }
      },
      query ? 200 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [backend, query, folder, grep, cwd]);
  useEffect(() => {
    setShowAllFileLines(false);
    setCommentTarget(null);
    setContent(null);
    if (!backend || !path || media) return;
    let alive = true;
    backend
      .readFile(cwd, path)
      .then((data) => {
        if (alive) setContent(data);
      })
      .catch((err) => {
        if (alive) setContent(String(err));
      });
    return () => {
      alive = false;
    };
  }, [cwd, path, backend, media]);
  const fileLines = useMemo(() => (content === null ? [] : content.split("\n")), [content]);
  const fileCapped =
    !showAllFileLines &&
    fileLines.length > FILE_LINE_CAP &&
    !(line !== undefined && line > FILE_LINE_CAP);
  const visibleFileLines = fileCapped ? fileLines.slice(0, FILE_LINE_CAP) : fileLines;
  useEffect(() => {
    if (match.current) match.current.scrollIntoView({ block: "center" });
    else code.current?.scrollTo(0, 0);
  }, [content, line, path]);

  const openFileCommentAt = useCallback(
    (lineNo: number) => {
      if (!threadId || !path) return;
      const start = Math.max(0, lineNo - 2);
      const end = Math.min(fileLines.length, lineNo + 2);
      const snippet = fileLines
        .slice(start, end)
        .map((text, idx) => `${start + idx + 1}: ${text}`)
        .join("\n");
      setCommentTarget({
        filePath: path,
        line: lineNo,
        side: "new",
        diffSnippet: snippet,
      });
    },
    [threadId, path, fileLines],
  );

  const submitFileComment = useCallback(
    (body: string) => {
      if (!threadId || !commentTarget) return;
      addReviewComment({
        threadId,
        filePath: commentTarget.filePath,
        startLine: commentTarget.line,
        endLine: commentTarget.line,
        side: "new",
        body,
        diffSnippet: commentTarget.diffSnippet,
        fenceLanguage: guessFenceLanguage(commentTarget.filePath),
      });
      setCommentTarget(null);
      workspaceStore.pushToast("Added review comment to composer", "success");
      code.current?.focus({ preventScroll: true });
    },
    [threadId, commentTarget],
  );

  const menuItems = useMemo(() => {
    if (!contextMenu) return [];
    const { row, rowIndex } = contextMenu;
    return [
      {
        id: "preview",
        label: row.directory ? "Open folder" : "Preview",
        shortcut: "Enter",
        run: () => openRow(rowIndex),
      },
      {
        id: "copy-rel",
        label: "Copy relative path",
        shortcut: "y",
        run: () => copyPath(row.path, "relative path"),
      },
      {
        id: "copy-abs",
        label: "Copy absolute path",
        shortcut: "Y",
        run: () => copyPath(absPathOf(row.path), "absolute path"),
      },
      {
        id: "ref",
        label: "Reference @path in composer",
        shortcut: "a",
        run: () => referenceInComposer(row.path),
      },
      {
        id: "editor",
        label: "Open in editor",
        shortcut: "e",
        run: () => openInEditor(row.path, row.line ? { line: row.line } : undefined),
      },
      {
        id: "reveal",
        label: "Reveal in folder",
        shortcut: "",
        run: () => openInEditor(row.path, { reveal: true }),
      },
    ];
  }, [contextMenu, openRow, copyPath, absPathOf, referenceInComposer, openInEditor]);

  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = () => closeContextMenu();
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" || e.key === "q") {
        closeContextMenu();
      } else if (e.key === "j" || e.key === "ArrowDown") {
        setMenuIdx((i) => (menuItems.length ? (i + 1) % menuItems.length : 0));
      } else if (e.key === "k" || e.key === "ArrowUp") {
        setMenuIdx((i) => (menuItems.length ? (i - 1 + menuItems.length) % menuItems.length : 0));
      } else if (e.key === "Enter") {
        const item = menuItems[menuIdx];
        closeContextMenu();
        item?.run();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, [contextMenu, menuItems, menuIdx, closeContextMenu]);

  useEffect(() => {
    if (!region || contextMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasPendingChord || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const st = workspaceStore.getState();
      if (st.activeModal || st.vimMode !== "NORMAL" || isEditableEventTarget(e.target)) return;
      if (region === "files-filter") return;
      const targetRow = selected;
      if (!targetRow) return;
      if (e.key === "y") {
        e.preventDefault();
        e.stopPropagation();
        copyPath(targetRow.path, "relative path");
      } else if (e.key === "Y") {
        e.preventDefault();
        e.stopPropagation();
        copyPath(absPathOf(targetRow.path), "absolute path");
      } else if (e.key === "a") {
        e.preventDefault();
        e.stopPropagation();
        referenceInComposer(targetRow.path);
      } else if (e.key === "e") {
        e.preventDefault();
        e.stopPropagation();
        openInEditor(targetRow.path, targetRow.line ? { line: targetRow.line } : undefined);
      } else if (e.key === "m") {
        e.preventDefault();
        e.stopPropagation();
        const rowEl = list.current?.children[clampedCursor] as HTMLElement | undefined;
        const rect = rowEl?.getBoundingClientRect() ?? list.current?.getBoundingClientRect();
        setMenuIdx(0);
        setContextMenu({
          row: targetRow,
          rowIndex: clampedCursor,
          x: Math.min(window.innerWidth - 220, Math.max(8, (rect?.left ?? 16) + 24)),
          y: Math.min(window.innerHeight - 210, Math.max(8, (rect?.bottom ?? 80))),
        });
      } else if (e.key === "c" && region === "files-preview" && threadId && path && !media && fileLines.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        openFileCommentAt(line ?? 1);
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [
    region,
    contextMenu,
    hasPendingChord,
    selected,
    clampedCursor,
    copyPath,
    absPathOf,
    referenceInComposer,
    openInEditor,
    threadId,
    path,
    media,
    fileLines.length,
    line,
    openFileCommentAt,
  ]);

  return (
    <div className="flex-1 min-h-0 flex flex-col font-mono text-[11px]">
      <div className="p-2 space-y-1">
        {(["tree", "grep"] as const).map((mode) => (
          <button
            key={mode}
            className={pill}
            aria-pressed={mode === filesMode}
            onClick={() => workspaceStore.setInspectorFilesMode(mode)}
          >
            {mode === "tree" ? "Files" : "Grep"}
          </button>
        ))}
        <input
          key={filesMode}
          ref={filterInput}
          {...inputProps}
          data-inspector-region="files-filter"
          onFocus={() => {
            selectRegion("files-filter");
            inputProps.onFocus();
          }}
          onBlur={() => {
            const state = workspaceStore.getState();
            if (state.activePane === "inspector" && state.activeRegion === "files-filter") {
              workspaceStore.setActiveRegion("files-list");
            }
            if (state.vimMode === "INSERT") inputProps.onBlur();
          }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (e.key === "j" || e.key === "k")) {
              e.preventDefault();
              e.stopPropagation();
              workspaceStore.focusDirection(e.key === "j" ? "down" : "up");
              return;
            }
            const direction = inputDirection(e);
            if (direction) {
              e.preventDefault();
              workspaceStore.setInspectorCursor(Math.max(0, Math.min(maxFileIdx, clampedCursor + direction)));
            } else if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
              openRow(clampedCursor);
            } else inputProps.onKeyDown(e);
          }}
          autoFocus={grep && region === "files-filter"}
          value={query}
          placeholder={grep ? "Search file contents…" : "Filter workspace files…"}
          onChange={(e) =>
            grep ? workspaceStore.setInspectorGrepQuery(e.target.value) : setFilter(e.target.value)
          }
        />
        {!grep && !filter && folder && (
          <button className={pill} onClick={parentFolder}>
            ↑ {folder}
          </button>
        )}
      </div>
      <div ref={list} tabIndex={-1} data-inspector-region="files-list"
        className={"max-h-44 overflow-auto outline-none border-b border-[var(--border)] px-1" + accent(region === "files-list")}>
        {rows.map((row, i) => {
          const commentCount = !row.directory ? (commentsByFile.get(row.path) ?? 0) : 0;
          return (
            <div
              key={i}
              className="group flex items-center gap-1"
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                workspaceStore.setInspectorCursor(i);
                setMenuIdx(0);
                setContextMenu({
                  row,
                  rowIndex: i,
                  x: Math.min(window.innerWidth - 220, Math.max(8, e.clientX)),
                  y: Math.min(window.innerHeight - 210, Math.max(8, e.clientY)),
                });
              }}
            >
              <button
                className={pill + " flex-1 min-w-0 block text-left truncate"}
                aria-pressed={!linked && clampedCursor === i}
                onClick={() => openRow(i)}
              >
                {row.directory ? "▸ " : ""}
                {row.path}
                {row.line && <span className="text-[var(--cyan)]">:{row.line}</span>}
                {commentCount > 0 && (
                  <span className="ml-1.5 px-1 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px]">
                    {commentCount}
                  </span>
                )}
                {row.text && <div className="truncate text-[var(--text-muted)]">{row.text.trim()}</div>}
              </button>
              <button
                type="button"
                title="File actions (m)"
                aria-label={`Actions for ${row.path}`}
                onClick={(e) => {
                  e.stopPropagation();
                  workspaceStore.setInspectorCursor(i);
                  const rect = e.currentTarget.getBoundingClientRect();
                  setMenuIdx(0);
                  setContextMenu({
                    row,
                    rowIndex: i,
                    x: Math.min(window.innerWidth - 220, Math.max(8, rect.left - 180)),
                    y: Math.min(window.innerHeight - 210, Math.max(8, rect.bottom + 2)),
                  });
                }}
                className="shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <MoreHorizontal className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
      {contextMenu && (
        <div
          role="menu"
          aria-label={`Actions for ${contextMenu.row.path}`}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-52 py-1 rounded-md border border-[var(--border-focus)] bg-[var(--bg-elevated)] shadow-xl font-sans text-xs"
        >
          {menuItems.map((item, idx) => (
            <button
              key={item.id}
              role="menuitem"
              type="button"
              onMouseEnter={() => setMenuIdx(idx)}
              onClick={() => {
                closeContextMenu();
                item.run();
              }}
              className={`w-full px-2.5 py-1.5 flex items-center justify-between text-left cursor-pointer ${
                idx === menuIdx
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              <span>{item.label}</span>
              {item.shortcut && <span className="font-mono text-[10px] text-[var(--text-muted)]">{item.shortcut}</span>}
            </button>
          ))}
        </div>
      )}
      {path && (
        <div className="flex items-center gap-1 px-2 py-1 border-b border-[var(--border)]/50">
          <span className="truncate" title={path}>
            {path}
          </span>
          {threadId && (
            <button
              type="button"
              title="Reference @path in composer (a)"
              className={pill + " shrink-0"}
              onClick={() => referenceInComposer(path)}
            >
              @ref
            </button>
          )}
          <button
            type="button"
            title="Open in Editor (e)"
            className={pill + " ml-auto shrink-0"}
            onClick={() => openInEditor(path, line ? { line } : undefined)}
          >
            Open in Editor
          </button>
        </div>
      )}
      <div
        ref={code}
        tabIndex={-1}
        data-scroll-pane="inspector"
        data-inspector-region="files-preview"
        onClick={() => selectRegion("files-preview")}
        className={"flex-1 overflow-auto outline-none whitespace-pre leading-relaxed bg-[var(--bg-status)] p-2" + accent(region === "files-preview")}
      >
        {media && path
          ? threadId
            ? <Media key={path} src={path} threadId={threadId} alt={path} />
            : "Open a thread to preview media"
          : content === null
          ? path
            ? "Loading…"
            : "Select a file"
          : (
            <>
              {visibleFileLines.map((text, i) => {
                const lineNo = i + 1;
                const lineComments = commentsForCurrentFile.get(lineNo) ?? EMPTY_REVIEW_COMMENTS;
                const isCommenting =
                  commentTarget !== null && commentTarget.filePath === path && commentTarget.line === lineNo;
                return (
                  <React.Fragment key={i}>
                    <div
                      ref={line === lineNo ? match : null}
                      className={
                        "group flex items-start " +
                        (line === lineNo ? "bg-[var(--accent-soft)] text-[var(--accent)] w-max min-w-full" : "")
                      }
                    >
                      {threadId && path ? (
                        <button
                          type="button"
                          title="Add review comment (c)"
                          aria-label={`Comment on ${path} line ${lineNo}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            openFileCommentAt(lineNo);
                          }}
                          className="select-none shrink-0 w-4 text-center opacity-0 group-hover:opacity-100 focus:opacity-100 text-[var(--accent)] hover:bg-[var(--accent-soft)] rounded cursor-pointer"
                        >
                          <MessageSquarePlus className="inline w-3 h-3" />
                        </button>
                      ) : (
                        <span className="select-none shrink-0 w-4" />
                      )}
                      <span className="select-none inline-block shrink-0 text-right w-10 mr-3 text-[var(--text-muted)]">
                        {lineNo}
                      </span>
                      <span>{text}</span>
                    </div>
                    {threadId && lineComments.length > 0 && (
                      <InlineCommentList comments={lineComments} threadId={threadId} />
                    )}
                    {isCommenting && commentTarget && (
                      <InlineCommentComposer
                        target={commentTarget}
                        onSubmit={submitFileComment}
                        onCancel={() => {
                          setCommentTarget(null);
                          code.current?.focus({ preventScroll: true });
                        }}
                      />
                    )}
                  </React.Fragment>
                );
              })}
              {fileCapped && (
                <button
                  type="button"
                  className={pill + " mt-2 border border-[var(--border)] bg-[var(--bg-elevated)]"}
                  onClick={() => setShowAllFileLines(true)}
                >
                  Show all {fileLines.length.toLocaleString()} lines
                </button>
              )}
            </>
          )}
      </div>
    </div>
  );
}
