import React, { useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import { FileCode2, FileDiff, FolderTree, RefreshCw, Terminal as TerminalIcon, X } from "lucide-react";
import type { DiffPreviewData, ProjectFileEntry } from "../protocol/types";
import { workspaceStore } from "../state/store";
import type { InspectorTab } from "../vim/types";

interface InspectorDrawerProps {
  readonly open: boolean;
  readonly active: boolean;
  readonly tab: InspectorTab;
  readonly cursor: number;
  readonly threadId: string | null;
  readonly cwd: string;
}

export const InspectorDrawer: React.FC<InspectorDrawerProps> = ({
  open,
  active,
  tab,
  cursor,
  threadId,
  cwd,
}) => {
  const [diff, setDiff] = useState<DiffPreviewData | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [files, setFiles] = useState<ReadonlyArray<ProjectFileEntry>>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>("");
  const [fileQuery, setFileQuery] = useState("");
  const termHostRef = useRef<HTMLDivElement | null>(null);
  const diffScrollRef = useRef<HTMLDivElement | null>(null);

  const loadDiff = () => {
    const backend = workspaceStore.getBackend();
    if (!backend) return;
    setDiffLoading(true);
    backend
      .getDiffPreview(cwd, threadId ?? undefined)
      .then((res) => setDiff(res))
      .catch(() => setDiff({ title: "Diff unavailable", diff: "", files: [] }))
      .finally(() => setDiffLoading(false));
  };

  const loadFiles = (query?: string) => {
    const backend = workspaceStore.getBackend();
    if (!backend) return;
    backend
      .listFiles(cwd, query)
      .then((list) => {
        setFiles(list);
        if (!selectedFile && list[0]) {
          openFile(list[0].path);
        }
      })
      .catch(() => setFiles([]));
  };

  const openFile = (path: string) => {
    setSelectedFile(path);
    const backend = workspaceStore.getBackend();
    if (!backend) return;
    backend
      .readFile(cwd, path)
      .then((content) => setFileContent(content))
      .catch(() => setFileContent("// Could not read file"));
  };

  useEffect(() => {
    if (!open) return;
    if (tab === "diff") loadDiff();
    if (tab === "files") loadFiles(fileQuery);
  }, [open, tab, cwd, threadId]);

  // Sync Vim cursor in Files tab
  useEffect(() => {
    if (!open || tab !== "files" || files.length === 0) return;
    const target = files[Math.min(cursor, files.length - 1)];
    if (target && target.path !== selectedFile) {
      openFile(target.path);
    }
  }, [cursor, tab, open, files]);

  // Attach real xterm.js PTY when Terminal tab is active
  useEffect(() => {
    if (!open || tab !== "terminal" || !threadId || !termHostRef.current) return;
    const backend = workspaceStore.getBackend();
    if (!backend) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 12,
      fontFamily: '"JetBrains Mono", "Fira Code", ui-monospace, monospace',
      theme: {
        background: "#0b0e14",
        foreground: "#d8dee9",
        cursor: "#7aa2f7",
        selectionBackground: "rgba(122,162,247,0.3)",
        black: "#15161e",
        red: "#f7768e",
        green: "#9ece6a",
        yellow: "#e0af68",
        blue: "#7aa2f7",
        magenta: "#bb9af7",
        cyan: "#7dcfff",
        white: "#a9b1d6",
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(termHostRef.current);
    fit.fit();

    let ctrlBackslashPending = false;
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== "keydown") return true;
      // Neovim terminal escape: Ctrl+\ followed by Ctrl+n (or Shift+Esc) returns to NORMAL mode
      if (ev.ctrlKey && ev.key === "\\") {
        ctrlBackslashPending = true;
        return false;
      }
      if (ctrlBackslashPending && ev.ctrlKey && ev.key.toLowerCase() === "n") {
        ctrlBackslashPending = false;
        term.blur();
        workspaceStore.setVimMode("NORMAL");
        return false;
      }
      ctrlBackslashPending = false;
      if (ev.ctrlKey && ["h", "j", "k", "l"].includes(ev.key)) {
        term.blur();
        workspaceStore.setVimMode("NORMAL");
        return false;
      }
      return true;
    });

    const onDataSub = term.onData((data) => {
      void backend.writeTerminal(threadId, data);
    });

    const unsub = backend.attachTerminal(threadId, cwd, term.cols, term.rows, (ev) => {
      if (ev.type === "snapshot" && ev.data) term.write(ev.data);
      else if (ev.type === "output" && ev.data) term.write(ev.data);
      else if (ev.type === "cleared") term.clear();
      else if (ev.type === "exited") term.writeln(`\r\n\x1b[90m[process exited ${ev.exitCode ?? 0}]\x1b[0m`);
      else if (ev.type === "error") term.writeln(`\r\n\x1b[31m[terminal error: ${ev.message}]\x1b[0m`);
    });

    const observer = new ResizeObserver(() => {
      try {
        fit.fit();
        void backend.resizeTerminal(threadId, term.cols, term.rows);
      } catch {}
    });
    observer.observe(termHostRef.current);

    return () => {
      observer.disconnect();
      onDataSub.dispose();
      unsub();
      term.dispose();
    };
  }, [open, tab, threadId, cwd]);

  if (!open) return null;

  const diffLines = (diff?.diff ?? "").split("\n");

  return (
    <aside
      onClick={() => workspaceStore.setActivePane("inspector")}
      className={`w-[320px] xl:w-[440px] max-w-[48vw] shrink-0 flex flex-col bg-[var(--bg-panel)] border-l transition-colors ${
        active ? "border-l-[var(--border-focus)]" : "border-l-[var(--border)]"
      }`}
    >
      {/* Inspector Tab Bar */}
      <div className="h-10 px-2 flex items-center gap-1 border-b border-[var(--border)] bg-[var(--bg-sidebar)] shrink-0">
        {(
          [
            { id: "diff", label: "Diff", icon: FileDiff },
            { id: "files", label: "Files", icon: FolderTree },
            { id: "terminal", label: "Terminal", icon: TerminalIcon },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.setInspectorTab(id);
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded font-mono text-[11px] cursor-pointer transition-colors ${
              tab === id
                ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}

        <div className="ml-auto flex items-center gap-1">
          {tab === "diff" && (
            <button
              type="button"
              title="Refresh Diff"
              onClick={(e) => {
                e.stopPropagation();
                loadDiff();
              }}
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${diffLoading ? "animate-spin" : ""}`} />
            </button>
          )}
          <button
            type="button"
            title="Close Inspector (q)"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.toggleInspector();
            }}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--red)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Tab Body */}
      {tab === "diff" && (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="px-3 py-2 border-b border-[var(--border)] bg-[var(--bg-elevated)]/60">
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span className="text-[var(--text-primary)] font-semibold truncate">
                {diff?.title ?? "Working Tree"}
              </span>
              <span className="text-[var(--text-muted)]">{diff?.files.length ?? 0} files</span>
            </div>
            {diff && diff.files.length > 0 && (
              <div className="mt-2 space-y-0.5 max-h-32 overflow-y-auto">
                {diff.files.map((f, idx) => (
                  <div
                    key={f.path}
                    onClick={() => workspaceStore.setInspectorCursor(idx)}
                    className={`flex items-center gap-2 px-2 py-0.5 rounded font-mono text-[11px] cursor-pointer ${
                      active && idx === cursor
                        ? "bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--border-focus)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <FileCode2 className="w-3 h-3 text-[var(--amber)] shrink-0" />
                    <span className="truncate">{f.path}</span>
                    <span className="ml-auto shrink-0 flex gap-1.5 text-[10px]">
                      <span className="text-[var(--green)]">+{f.additions}</span>
                      <span className="text-[var(--red)]">-{f.deletions}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div
            ref={diffScrollRef}
            data-scroll-pane="inspector"
            className="flex-1 overflow-auto bg-[var(--bg-status)] p-2.5 font-mono text-[11px] leading-relaxed"
          >
            {diffLines.filter(Boolean).length === 0 ? (
              <div className="py-10 text-center text-[var(--text-muted)]">
                Working tree is clean.
              </div>
            ) : (
              diffLines.map((line, i) => {
                const cls = line.startsWith("diff --git")
                  ? "text-[var(--accent)] font-semibold mt-3 first:mt-0 border-t border-[var(--border)] pt-2 block"
                  : line.startsWith("+") && !line.startsWith("+++")
                    ? "text-[var(--green)] bg-[var(--green-soft)] block -mx-2.5 px-2.5"
                    : line.startsWith("-") && !line.startsWith("---")
                      ? "text-[var(--red)] bg-[var(--red-soft)] block -mx-2.5 px-2.5"
                      : line.startsWith("@@")
                        ? "text-[var(--purple)] block mt-1"
                        : "text-[var(--text-secondary)] block";
                return (
                  <span key={i} className={cls}>
                    {line || " "}
                  </span>
                );
              })
            )}
          </div>
        </div>
      )}

      {tab === "files" && (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="p-2 border-b border-[var(--border)]">
            <input
              type="text"
              value={fileQuery}
              onFocus={() => workspaceStore.setVimMode("INSERT")}
              onBlur={() => workspaceStore.setVimMode("NORMAL")}
              onChange={(e) => {
                setFileQuery(e.target.value);
                loadFiles(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.currentTarget.blur();
                  workspaceStore.setVimMode("NORMAL");
                }
              }}
              placeholder="Filter workspace files..."
              className="w-full px-2.5 py-1 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-focus)]"
            />
          </div>
          <div className="max-h-44 overflow-y-auto border-b border-[var(--border)] p-1.5 space-y-0.5">
            {files.map((f, idx) => (
              <div
                key={f.path}
                onClick={() => {
                  workspaceStore.setInspectorCursor(idx);
                  openFile(f.path);
                }}
                className={`flex items-center gap-2 px-2 py-1 rounded font-mono text-[11px] cursor-pointer ${
                  f.path === selectedFile
                    ? "bg-[var(--bg-active)] text-[var(--accent)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <FileCode2 className="w-3 h-3 shrink-0" />
                <span className="truncate">{f.path}</span>
              </div>
            ))}
          </div>
          <pre
            data-scroll-pane="inspector"
            className="flex-1 overflow-auto bg-[var(--bg-status)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-primary)] whitespace-pre"
          >
            {fileContent || "// Select a file with j/k"}
          </pre>
        </div>
      )}

      {tab === "terminal" && (
        <div className="flex-1 min-h-0 flex flex-col bg-[#0b0e14]">
          <div className="px-3 py-1 border-b border-[var(--border)] bg-[var(--bg-status)] text-[10px] font-mono text-[var(--text-muted)] flex items-center justify-between">
            <span className="truncate">{cwd}</span>
            <span>Ctrl+\ Ctrl+n → NORMAL</span>
          </div>
          <div
            ref={termHostRef}
            onClick={() => workspaceStore.setVimMode("INSERT")}
            className="flex-1 min-h-0 w-full overflow-hidden"
          />
        </div>
      )}

      <div className="px-2.5 py-1 border-t border-[var(--border)] bg-[var(--bg-sidebar)] text-[10px] font-mono text-[var(--text-muted)] flex items-center justify-between">
        <span>Tab switch · j/k move · q close</span>
        <span>Ctrl+h ← pane</span>
      </div>
    </aside>
  );
};
