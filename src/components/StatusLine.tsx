import React, { useEffect, useRef } from "react";
import { GitBranch, HelpCircle, Plug, Sparkles } from "lucide-react";
import type { ConnectionState, ThreadShell } from "../protocol/types";
import { filterExCommands } from "../vim/commands";
import type { KeyEngineState, PaneId, ThemeId, VimMode } from "../vim/types";

interface StatusLineProps {
  readonly usage: React.ReactNode;
  readonly mode: VimMode;
  readonly activePane: PaneId;
  readonly keyState: KeyEngineState;
  readonly thread: ThreadShell | null;
  readonly connection: ConnectionState;
  readonly theme: ThemeId;
  readonly commandText: string;
  readonly searchText: string;
  readonly onCommandChange: (val: string) => void;
  readonly onCommandSubmit: (val: string) => void;
  readonly onSearchChange: (val: string) => void;
  readonly onSearchSubmit: () => void;
  readonly onCancelInput: () => void;
  readonly onOpenConnection: () => void;
  readonly onOpenHelp: () => void;
}

const MODE_STYLE: Record<VimMode, string> = {
  NORMAL: "bg-[var(--accent)] text-[#0b0e14]",
  INSERT: "bg-[var(--green)] text-[#0b0e14]",
  COMMAND: "bg-[var(--purple)] text-[#0b0e14]",
  SEARCH: "bg-[var(--amber)] text-[#0b0e14]",
};

export const StatusLine: React.FC<StatusLineProps> = React.memo(({
  usage,
  mode,
  activePane,
  keyState,
  thread,
  connection,
  theme,
  commandText,
  searchText,
  onCommandChange,
  onCommandSubmit,
  onSearchChange,
  onSearchSubmit,
  onCancelInput,
  onOpenConnection,
  onOpenHelp,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (mode === "COMMAND" || mode === "SEARCH") {
      inputRef.current?.focus();
    }
  }, [mode]);

  const suggestions = mode === "COMMAND" ? filterExCommands(commandText).slice(0, 6) : [];

  return (
    <footer className="relative h-7 whitespace-nowrap bg-[var(--bg-status)] border-t border-[var(--border)] flex items-center text-[11px] font-mono select-none shrink-0 z-30">
      {/* Ex-command autocomplete strip */}
      {mode === "COMMAND" && suggestions.length > 0 && (
        <div className="absolute bottom-7 left-0 right-0 bg-[var(--bg-sidebar)] border-t border-[var(--border)] px-3 py-1.5 flex items-center gap-4 overflow-x-auto shadow-lg">
          {suggestions.map((cmd) => (
            <button
              key={cmd.name}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onCommandChange(cmd.name + " ");
              }}
              className="inline-flex items-center gap-1.5 shrink-0 hover:text-[var(--text-primary)] cursor-pointer"
            >
              <span className="text-[var(--purple)] font-semibold">{cmd.usage}</span>
              <span className="text-[var(--text-muted)] text-[10px]">{cmd.description}</span>
            </button>
          ))}
        </div>
      )}

      {/* Mode Pill */}
      <span className={`h-full px-2.5 inline-flex items-center font-bold tracking-wider ${MODE_STYLE[mode]}`}>
        {mode}
      </span>

      <div className={mode === "COMMAND" || mode === "SEARCH" ? "hidden" : "order-1 ml-auto h-full shrink-0"}>
        {usage}
      </div>

      {/* Command or Search inline input */}
      {mode === "COMMAND" || mode === "SEARCH" ? (
        <div className="flex-1 flex items-center px-2 gap-1">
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
            onKeyDown={(e) => {
              if (e.key === "Escape" || (e.ctrlKey && e.key === "[")) {
                e.preventDefault();
                onCancelInput();
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (mode === "COMMAND") onCommandSubmit(commandText);
                else onSearchSubmit();
              } else if (e.key === "Tab" && mode === "COMMAND" && suggestions[0]) {
                e.preventDefault();
                onCommandChange(suggestions[0].name + " ");
              }
            }}
            placeholder={
              mode === "COMMAND"
                ? "vsplit | diff | browser | grep | term | wt | git | theme gruvbox | help"
                : "filter threads..."
            }
            className="flex-1 bg-transparent text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none text-[11px]"
          />
        </div>
      ) : (
        <>
          {/* Pane Segment */}
          <span className="hidden sm:inline-flex h-full px-2.5 items-center bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-r border-[var(--border)] uppercase text-[10px]">
            {activePane}
          </span>

          {/* Git Branch */}
          {thread?.branch && (
            <span className="px-2.5 hidden md:inline-flex items-center gap-1 text-[var(--cyan)] border-r border-[var(--border)] truncate max-w-[200px]">
              <GitBranch className="w-3 h-3 shrink-0" />
              <span className="truncate">{thread.branch}</span>
            </span>
          )}

          {/* Model */}
          {thread?.modelSelection?.model && (
            <span className="hidden lg:inline-flex min-w-0 max-w-[18vw] px-2.5 items-center gap-1 text-[var(--purple)] border-r border-[var(--border)]">
              <Sparkles className="w-3 h-3 shrink-0" />
              <span className="truncate">{thread.modelSelection.model}</span>
            </span>
          )}

          {/* Center spacer / quick hint */}
          <span className="hidden xl:inline-block truncate px-3 text-[var(--text-muted)] text-[10.5px]">
            {mode === "INSERT"
              ? "Shift+Enter newline · Alt+v voice · Esc normal"
              : activePane === "sidebar"
                ? "j/k move · Enter open · v split · Tab filter · / find"
                : activePane === "inspector"
                  ? "Tab / Shift+Tab switch · q close"
                  : "i compose · Space commands · g1–9 threads · ? help"}
          </span>

          {/* Right side segments */}
          <div className="order-2 shrink-0 h-full flex items-center">
            {(keyState.countBuffer || keyState.pendingKeys) && (
              <span className="h-full px-2.5 inline-flex items-center bg-[var(--amber-soft)] text-[var(--amber)] font-bold border-l border-[var(--border)]">
                {keyState.countBuffer}
                {keyState.pendingKeys}
              </span>
            )}

            <span className="hidden lg:inline-flex h-full px-2 items-center text-[var(--text-muted)] border-l border-[var(--border)] text-[10px]">
              {theme}
            </span>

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
              <span className="hidden sm:block text-[var(--text-secondary)] max-w-[16vw] truncate">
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
              title="Vim Keybindings Reference (Space ?)"
              className="h-full px-2 inline-flex items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] border-l border-[var(--border)] cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
          </div>
        </>
      )}
    </footer>
  );
});
