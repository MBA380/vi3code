import React, { useEffect, useRef, useState } from "react";
import { ArrowUpCircle, ChevronRight, Plug } from "lucide-react";
import type { UpdateInfo } from "../protocol/updateChecker";
import type { ConnectionState, ThreadShell } from "../protocol/types";
import { workspaceStore, type WorkspaceState } from "../state/store";
import { resolveModelDisplay } from "../utils/display";
import { ProviderGlyph } from "./ProviderGlyph";
import { inputDirection, visiblePanes } from "../vim/navigation";
import { filterExCommands } from "../vim/commands";
import type { InspectorTab, KeyEngineState, PaneId, PaneRegion, VimMode } from "../vim/types";

interface StatusLineProps {
  readonly usage: React.ReactNode;
  readonly mode: VimMode;
  readonly activePane: PaneId;
  readonly keyState: KeyEngineState;
  readonly thread: ThreadShell | null;
  readonly connection: ConnectionState;
  readonly sidebarOpen: boolean;
  readonly hasSecondary: boolean;
  readonly inspectorOpen: boolean;
  readonly inspectorTab: InspectorTab;
  readonly activeRegion: PaneRegion;
  readonly providers?: NonNullable<WorkspaceState["serverConfig"]>["providers"];
  readonly edgeHint?: string;
  readonly commandText: string;
  readonly searchText: string;
  readonly onCommandChange: (val: string) => void;
  readonly onCommandSubmit: (val: string) => void;
  readonly onSearchChange: (val: string) => void;
  readonly onSearchMove: (direction: 1 | -1) => void;
  readonly onSearchSubmit: (split: boolean, keepFilter: boolean) => void;
  readonly onCancelInput: () => void;
  readonly onOpenConnection: () => void;
  readonly onOpenHelp: () => void;
  readonly availableUpdate?: UpdateInfo | null;
  readonly onOpenUpdate?: () => void;
}

const MODE_STYLE = {
  NORMAL: "bg-[var(--accent)]",
  INSERT: "bg-[var(--green)]",
  TERMINAL: "bg-[var(--green)]",
  BROWSER: "bg-[var(--cyan)]",
  COMMAND: "bg-[var(--purple)]",
  SEARCH: "bg-[var(--amber)]",
};

const TAB_LABELS: Record<InspectorTab, string> = {
  diff: "Diff", files: "Files", terminal: "Terminal", browser: "Browser",
};

const REGION_HINTS: Record<PaneRegion, string> = {
  "sidebar-list": "Enter open · v split · / find",
  transcript: "i compose · Space commands",
  composer: "Composer · Ctrl+k read",
  "queue-editor": "Queued prompt · Esc return",
  find: "Find · Enter next · Esc close",
  "diff-list": "Changes · Enter preview",
  "diff-preview": "Preview · Ctrl+k list",
  "files-filter": "Filter · Ctrl+j list",
  "files-list": "Files · Ctrl+k filter · Enter open",
  "files-preview": "Preview · Ctrl+k list",
  "terminal-sessions": "Sessions · Ctrl+j terminal",
  terminal: "Shift+Esc release · Alt+h left",
  "browser-address": "Address · Ctrl+j page",
  "browser-viewport": "Ctrl+k address · Alt+h left",
};

export const StatusLine: React.FC<StatusLineProps> = React.memo(({
  usage,
  mode,
  activePane,
  keyState,
  thread,
  connection,
  sidebarOpen,
  hasSecondary,
  inspectorOpen,
  inspectorTab,
  activeRegion,
  providers,
  edgeHint,
  commandText,
  searchText,
  onCommandChange,
  onCommandSubmit,
  onSearchChange,
  onSearchMove,
  onSearchSubmit,
  onCancelInput,
  onOpenConnection,
  onOpenHelp,
  availableUpdate,
  onOpenUpdate,
}) => {
  const modeLabel = mode === "INSERT" && activePane === "inspector"
    ? activeRegion === "terminal" ? "TERMINAL" : activeRegion === "browser-viewport" ? "BROWSER" : mode
    : mode;
  const panes = visiblePanes({ sidebarOpen, hasSecondary, inspectorOpen });
  const labels = { sidebar: "Sidebar", primary: "P1", secondary: "P2", inspector: TAB_LABELS[inspectorTab] };
  const model = resolveModelDisplay(thread?.modelSelection, providers);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const submittedOrCancelledRef = useRef(false);

  useEffect(() => {
    if (mode === "COMMAND" || mode === "SEARCH") {
      submittedOrCancelledRef.current = false;
      inputRef.current?.focus();
    }
  }, [mode]);

  const suggestions = mode === "COMMAND" && !/\s/.test(commandText) ? filterExCommands(commandText) : [];
  const [choice, setChoice] = useState(-1);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setChoice(-1);
    strip.current?.scrollTo(0, 0);
  }, [commandText, mode]);
  useEffect(() => {
    if (choice >= 0) strip.current?.children[choice]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [choice]);

  return (
    <footer className="relative h-7 whitespace-nowrap bg-[var(--bg-status)] border-t border-[var(--border)] text-[11px] font-mono select-none shrink-0 z-30">
      {/* Ex-command autocomplete strip */}
      {mode === "COMMAND" && suggestions.length > 0 && (
        <div ref={strip} className="absolute bottom-7 left-0 right-0 bg-[var(--bg-sidebar)] border-t border-[var(--border)] px-3 py-1.5 flex items-center gap-4 overflow-x-auto shadow-lg">
          {suggestions.map((cmd, index) => (
            <button
              key={cmd.name}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onCommandChange(cmd.name + " ");
              }}
              aria-current={choice === index}
              className="inline-flex items-center gap-1.5 shrink-0 px-1.5 rounded aria-current:bg-[var(--accent-soft)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <span className="text-[var(--purple)] font-semibold">{cmd.usage}</span>
              <span className="text-[var(--text-muted)] text-[10px]">{cmd.description}</span>
            </button>
          ))}
        </div>
      )}

      <div className="h-full w-full min-w-0 flex items-center overflow-hidden">
        {/* Mode Pill */}
        <span className={`ml-1 shrink-0 rounded px-1.5 py-0.5 text-[var(--bg-status)] font-bold tracking-wider ${MODE_STYLE[modeLabel]}`}>
          {modeLabel}
        </span>

        <div className={mode === "COMMAND" || mode === "SEARCH" ? "hidden" : "order-1 h-full shrink-0 max-[560px]:hidden"}>
          {usage}
        </div>

        {/* Command or Search inline input */}
        {mode === "COMMAND" || mode === "SEARCH" ? (
          <div className="min-w-0 flex-1 flex items-center px-2 gap-1">
            <span className={mode === "COMMAND" ? "text-[var(--purple)] font-bold" : "text-[var(--amber)] font-bold"}>
              {mode === "COMMAND" ? ":" : "/"}
            </span>
            <input
              ref={inputRef}
              type="text"
              value={mode === "COMMAND" ? commandText : searchText}
              onChange={(e) =>
                mode === "COMMAND" ? onCommandChange(e.target.value) : onSearchChange(e.target.value)
              }
              onBlur={() => {
                // A mouse click outside the bar should never strand normal-mode keys.
                if (submittedOrCancelledRef.current) return;
                if (mode === "SEARCH") onSearchSubmit(false, true);
                else onCancelInput();
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                const direction = inputDirection(e);
                if (direction && mode === "SEARCH") {
                  e.preventDefault();
                  onSearchMove(direction);
                } else if (direction && suggestions.length) {
                  e.preventDefault();
                  setChoice(i => i < 0 ? (direction === 1 ? 0 : suggestions.length - 1) : (i + direction + suggestions.length) % suggestions.length);
                } else if (e.key === "Escape" || (e.ctrlKey && e.key === "[")) {
                  e.preventDefault();
                  submittedOrCancelledRef.current = true;
                  onCancelInput();
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  submittedOrCancelledRef.current = true;
                  if (mode === "COMMAND") onCommandSubmit(suggestions[choice]?.name ?? commandText);
                  else onSearchSubmit(e.ctrlKey || e.shiftKey || e.metaKey, false);
                } else if (e.key === "Tab" && !e.ctrlKey && !e.metaKey) {
                  e.preventDefault();
                  if (mode === "SEARCH") {
                    submittedOrCancelledRef.current = true;
                    onSearchSubmit(false, true);
                  } else if (suggestions.length) onCommandChange((suggestions[choice] ?? suggestions[0]).name + " ");
                }
              }}
              placeholder={
                mode === "COMMAND"
                  ? "vsplit | diff | browser | grep | term | wt | git | theme gruvbox | help"
                  : "filter threads..."
              }
              aria-label={mode === "COMMAND" ? "Command" : "Filter threads"}
              className="flex-1 min-w-0 bg-transparent text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none text-[11px]"
            />
            <span className="hidden md:inline text-[var(--text-muted)]">
              {mode === "COMMAND" ? "↑ ↓ select · Tab complete · Enter run" : "↑ ↓ select · Enter open · Shift+Enter split · Tab keep filter · Esc cancel"}
            </span>
          </div>
        ) : (
          <>
            <nav aria-label="Workspace panes" className="mx-1 flex shrink-0 items-center sm:mx-2">
              {panes.map((pane, index) => (
                <React.Fragment key={pane}>
                  {index > 0 && <ChevronRight aria-hidden size={11} className="text-[var(--text-muted)]" />}
                  <button
                    type="button"
                    aria-current={pane === activePane ? "location" : undefined}
                    className={`rounded px-1 py-0.5 sm:px-1.5 cursor-pointer ${pane === activePane
                      ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"}`}
                    onClick={() => workspaceStore.focusPane(pane)}
                  >
                    {labels[pane]}
                  </button>
                </React.Fragment>
              ))}
            </nav>
            {(keyState.countBuffer || keyState.pendingKeys) && (
              <span className="shrink-0 rounded px-1.5 bg-[var(--amber-soft)] text-[var(--amber)] font-bold">
                {keyState.countBuffer}{keyState.pendingKeys}
              </span>
            )}
            <span role="status" className="min-w-0 flex-1 truncate px-1 text-[var(--text-muted)] text-[10.5px]">
              {edgeHint ?? REGION_HINTS[activeRegion]}
            </span>
            {model.rawModelId && (
              <span
                title={model.providerLabel + " · " + model.modelLabel}
                className="hidden md:inline-flex max-w-[19vw] min-w-0 items-center gap-1.5 px-2.5 text-[var(--text-secondary)]"
              >
                <ProviderGlyph providerId={model.providerId} driverKind={model.driverKind} label={model.providerLabel} size={14} />
                <span className="truncate">{model.modelLabel}</span>
              </span>
            )}
            <div className="order-2 shrink-0 h-full flex items-center">
              {availableUpdate && onOpenUpdate && (
                <button
                  type="button"
                  onClick={onOpenUpdate}
                  title={`vi3code ${availableUpdate.tagName} available (click to view release)`}
                  className="h-full px-2 inline-flex items-center gap-1 text-[var(--accent)] hover:bg-[var(--accent-soft)] border-l border-[var(--border)] font-semibold cursor-pointer"
                >
                  <ArrowUpCircle className="w-3 h-3 shrink-0" />
                  <span className="hidden sm:inline">{availableUpdate.tagName}</span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenConnection}
                title="Connection & T3 Code Server (Space c)"
                className="h-full px-2.5 inline-flex items-center gap-1.5 border-l border-[var(--border)] hover:bg-[var(--bg-elevated)] cursor-pointer"
              >
                <Plug className="w-3 h-3 text-[var(--text-muted)]" />
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    connection.status === "connected"
                      ? connection.mode === "demo"
                        ? "bg-[var(--amber)]"
                        : "bg-[var(--green)]"
                      : connection.status === "connecting"
                        ? "bg-[var(--cyan)] animate-pulse"
                        : "bg-[var(--red)]"
                  }`}
                />
                <span className="hidden lg:block text-[var(--text-secondary)] max-w-[12vw] truncate">
                  {connection.status === "connected"
                    ? connection.mode === "demo"
                      ? "sandbox"
                      : connection.label
                    : connection.status}
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenHelp}
                aria-label="Vim keybindings help"
                title="Vim Keybindings Reference (Space ?)"
                className="h-full px-2 inline-flex items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] border-l border-[var(--border)] cursor-pointer"
              >
                <span className="font-bold text-xs">?</span>
              </button>
            </div>
          </>
        )}
      </div>
    </footer>
  );
});
