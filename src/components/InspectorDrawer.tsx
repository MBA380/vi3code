import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Media } from "./RichMarkdown";
import { mediaKind } from "./workspaceMedia";
import type { Terminal as XTerm } from "@xterm/xterm";
import { Globe, FileDiff, FolderTree, RefreshCw, Terminal as TerminalIcon, X } from "lucide-react";
import type { TerminalSummaryInfo, DiffPreviewData, BranchCommitInfo, VcsStatusInfo } from "../protocol/types";
import { type WorkspaceState, useWorkspaceSelector, workspaceStore } from "../state/store";
import { defaultRegion, indexDiff, inputDirection, nextMatch } from "../vim/navigation";
import type { InspectorTab, PaneRegion, VimAction } from "../vim/types";

const LazyBrowserPane = React.lazy(() =>
  import("./BrowserPane").then((m) => ({ default: m.BrowserPane })),
);

const DIFF_LINE_CAP = 2000;
const FILE_LINE_CAP = 1500;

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
            next[k] = { ...old, summaries, ids, active: ids.includes(old.active) ? old.active : ids[0] ?? "" };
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
    if (!ready || !threadId || !open || tab !== "terminal") return;
    setSessions((prev) => prev[key] ? prev : { ...prev, [key]: newTerminal(emptySession) });
  }, [ready, key, threadId, open, tab]);

  function changeSession(update: (current: Session) => Session) {
    setSessions((prev) => ({ ...prev, [key]: update(prev[key] ?? emptySession) }));
  }
  async function closeTerm(id: string) {
    if (!backend || !threadId) return;
    try {
      await backend.closeTerminal(threadId, id);
      setSessions((prev) => removeTerminal(prev, key, id));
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

      let terminalEnded = false;
      const onDataSub = term.onData((data) => {
        if (terminalEnded) return;
        void backend.writeTerminal(threadId, data, activeTermId).catch(report);
      });

      const unsub = backend.attachTerminal(
        threadId,
        cwd,
        term.cols,
        term.rows,
        (ev) => {
          if (disposed) return;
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
            term.writeln("\r\n\x1b[90m[terminal closed]\x1b[0m");
          } else if (ev.type === "cleared") term.clear();
          else if (ev.type === "exited") {
            terminalEnded = true;
            term.writeln(`\r\n\x1b[90m[process exited ${ev.exitCode ?? 0}]\x1b[0m`);
          } else if (ev.type === "error") term.writeln(`\r\n\x1b[31m[terminal error: ${sanitizeTerminalText(String(ev.message ?? ""))}]\x1b[0m`);
        },
        activeTermId,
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
          {...{ cwd, threadId, cursor, revision, setLoading, navigationRef, region }}
          refresh={refreshDiff}
        />
      )}
      {tab === "files" && <FilesPanel key={key + cwd} {...{ cwd, threadId, cursor, fileToOpen, filesMode, grepQuery, navigationRef, region, focusRequest }} />}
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

function DiffPanel({
  navigationRef,
  region,
  cwd,
  threadId,
  cursor,
  revision,
  setLoading,
  refresh,
}: Pick<InspectorDrawerProps, "navigationRef" | "cwd" | "threadId" | "cursor"> & {
  region?: PaneRegion;
  revision: number;
  setLoading: (v: boolean) => void;
  refresh: () => void;
}) {
  const backend = workspaceStore.getBackend();
  const [status, setStatus] = useState<VcsStatusInfo | null>(null);
  const [diff, setDiff] = useState<DiffPreviewData | null>(null);
  const [source, setSource] = useState<"working-tree" | "branch-range" | "commits">("working-tree");
  const [commits, setCommits] = useState<readonly BranchCommitInfo[]>([]);
  const [sha, setSha] = useState("");
  const [message, setMessage] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showAllDiffLines, setShowAllDiffLines] = useState(false);
  const stats = useRef<HTMLDivElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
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
    let alive = true;
    setLoading(true);
    backend
      .getDiffPreview(cwd, {
        threadId: threadId ?? undefined,
        ...(source === "commits" ? { commitSha: sha } : { sourceKind: source }),
      })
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
  }, [source, sha, threadId, backend, cwd, revision, setLoading]);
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
  const diffFiles = useMemo(() => (Array.isArray(diff?.files) ? diff.files : []), [diff]);
  const diffText = typeof diff?.diff === "string" ? diff.diff : "";
  const diffLines = useMemo(() => (diffText ? diffText.split("\n") : []), [diffText]);
  const patch = useMemo(() => indexDiff(diffLines, diffFiles), [diffLines, diffFiles]);
  const maxDiffIdx = Math.max(0, (diffFiles.length || 1) - 1);
  const clampedDiffCursor = Math.min(cursor, maxDiffIdx);
  useEffect(() => {
    setShowAllDiffLines(false);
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
  const diffCapped = !showAllDiffLines && diffLines.length > DIFF_LINE_CAP;
  const visibleDiffLines = diffCapped ? diffLines.slice(0, DIFF_LINE_CAP) : diffLines;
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
        <button className={pill} disabled={busy} onClick={() => void run("pull")}>
          Pull
        </button>
        <button className={pill} aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
          Commit / Push {expanded ? "▴" : "▾"}
        </button>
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
        <div>
          {(["working-tree", "branch-range", "commits"] as const).map((kind, i) => (
            <button
              key={kind}
              className={pill}
              aria-pressed={kind === source}
              onClick={() => {
                if (kind !== source) {
                  setSource(kind);
                  setSha("");
                  workspaceStore.setInspectorCursor(0);
                }
              }}
            >
              {["Working Tree", "Branch Range", "Commits"][i]}
            </button>
          ))}
        </div>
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
        {diffFiles.map((f, i) => (
          <button
            key={f.path}
            aria-pressed={clampedDiffCursor === i}
            className={pill + " flex w-full gap-2"}
            onClick={() => {
              setHunk(null);
              workspaceStore.setInspectorCursor(i);
              jump(i);
            }}
          >
            <span className="truncate">{f.path}</span>
            <span className="ml-auto text-[var(--green)]">+{f.additions}</span>
            <span className="text-[var(--red)]">-{f.deletions}</span>
          </button>
        ))}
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
                  {visibleDiffLines.map((line, i) => {
                    const index = patch.headers.get(i);
                    if (index !== undefined) {
                      return (
                        <button
                          key={i}
                          data-stat={index}
                          className="block font-bold text-[var(--accent)] hover:underline"
                          onClick={() => {
                            setHunk(null);
                            workspaceStore.setInspectorCursor(index);
                            jump(index);
                          }}
                        >
                          {line}
                        </button>
                      );
                    }
                    return (
                      <div
                        key={i}
                        data-hunk={line.startsWith("@@") ? i : undefined}
                        className={
                          line.startsWith("@@")
                            ? "text-[var(--purple)]" + (i === hunk ? " bg-[var(--accent-soft)]" : "")
                            : line.startsWith("+")
                              ? "text-[var(--green)] bg-[var(--green-soft)]"
                              : line.startsWith("-")
                                ? "text-[var(--red)] bg-[var(--red-soft)]"
                                : "text-[var(--text-secondary)]"
                        }
                      >
                        {line || " "}
                      </div>
                    );
                  })}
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
function FilesPanel({
  threadId,
  navigationRef,
  region,
  focusRequest,
  cwd,
  cursor,
  fileToOpen,
  filesMode,
  grepQuery,
}: Pick<InspectorDrawerProps, "navigationRef" | "cwd" | "threadId" | "cursor" | "fileToOpen" | "filesMode" | "grepQuery"> & {
  region?: PaneRegion;
  focusRequest: WorkspaceState["focusRequest"];
}) {
  const backend = workspaceStore.getBackend();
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
  React.useLayoutEffect(() => {
    const state = workspaceStore.getState();
    if (state.activePane === "inspector" && state.activeRegion === "files-filter" && !state.activeModal) {
      filterInput.current?.focus({ preventScroll: true });
    } else {
      filterInput.current?.blur();
    }
  }, [region, focusRequest, filesMode]);

  function openRow(index: number) {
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
  }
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
        {rows.map((row, i) => (
          <button
            key={i}
            className={pill + " block text-left w-full truncate"}
            aria-pressed={!linked && clampedCursor === i}
            onClick={() => openRow(i)}
          >
            {row.directory ? "▸ " : ""}
            {row.path}
            {row.line && <span className="text-[var(--cyan)]">:{row.line}</span>}
            {row.text && <div className="truncate text-[var(--text-muted)]">{row.text.trim()}</div>}
          </button>
        ))}
      </div>
      {path && (
        <div className="flex items-center px-2 py-1">
          <span className="truncate" title={path}>
            {path}
          </span>
          <button
            className={pill + " ml-auto shrink-0"}
            onClick={() =>
              void backend?.openInEditor(path.startsWith("/") ? path : cwd + "/" + path).catch(report)
            }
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
              {visibleFileLines.map((text, i) => (
                <div
                  key={i}
                  ref={line === i + 1 ? match : null}
                  className={line === i + 1 ? "bg-[var(--accent-soft)] text-[var(--accent)] w-max min-w-full" : ""}
                >
                  <span className="select-none inline-block text-right w-10 mr-3 text-[var(--text-muted)]">
                    {i + 1}
                  </span>
                  {text}
                </div>
              ))}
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
