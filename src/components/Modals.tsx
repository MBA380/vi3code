import React, { useEffect, useRef, useState } from "react";
import { GitBranch, Keyboard, Plug, RotateCcw, Sparkles, X } from "lucide-react";
import type { ConnectionState, ModelSelection, ProjectShell, ServerConfigSnapshot, ThreadShell } from "../protocol/types";
import { detectDesktopBootstrap } from "../protocol/t3Connection";
import { loadSavedRemoteConfig, workspaceStore } from "../state/store";
import { ALL_KEYBINDINGS_REFERENCE } from "../vim/keyEngine";

interface ModalShellProps {
  readonly title: string;
  readonly icon: React.ReactNode;
  readonly onClose: () => void;
  readonly wide?: boolean;
  readonly children: React.ReactNode;
}

const ModalShell: React.FC<ModalShellProps> = ({ title, icon, onClose, wide, children }) => (
  <div
    onClick={onClose}
    className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
  >
    <div
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      className={`w-full ${wide ? "max-w-3xl" : "max-w-lg"} rounded-xl border border-[var(--border-focus)]/70 bg-[var(--bg-sidebar)] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]`}
    >
      <div className="px-4 py-2.5 border-b border-[var(--border)] bg-[var(--bg-elevated)] flex items-center gap-2">
        {icon}
        <h2 className="font-mono font-semibold text-xs text-[var(--text-primary)]">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          className="ml-auto p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="p-4 overflow-y-auto">{children}</div>
    </div>
  </div>
);

export const NewThreadModal: React.FC<{
  readonly open: boolean;
  readonly defaultWorktree: boolean;
  readonly projects: ReadonlyArray<ProjectShell>;
  readonly onClose: () => void;
}> = ({ open, defaultWorktree, projects, onClose }) => {
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [worktree, setWorktree] = useState(defaultWorktree);
  const [baseRef, setBaseRef] = useState("");
  const [interactionMode, setInteractionMode] = useState<"default" | "plan">("default");
  const titleRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setWorktree(defaultWorktree);
      setProjectId((prev) => prev || projects[0]?.id || "");
      setTitle("");
      setPrompt("");
      setBaseRef("");
      setTimeout(() => titleRef.current?.focus(), 0);
    }
  }, [open, defaultWorktree, projects]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) return;
    onClose();
    void workspaceStore.launchThread({
      projectId,
      title: title.trim() || prompt.trim().slice(0, 48) || "New thread",
      initialPrompt: prompt.trim() || undefined,
      worktree,
      baseRef: baseRef.trim() || undefined,
      interactionMode,
    });
  };

  return (
    <ModalShell
      title={worktree ? "Launch New Worktree Thread" : "New Thread"}
      icon={<GitBranch className="w-4 h-4 text-[var(--cyan)]" />}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3 text-xs font-mono">
        <div>
          <label className="block text-[var(--text-muted)] mb-1">Project</label>
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-focus)]"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} ({p.workspaceRoot})
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-4">
          <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={worktree}
              onChange={(e) => setWorktree(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            Isolated Git Worktree
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={interactionMode === "plan"}
              onChange={(e) => setInteractionMode(e.target.checked ? "plan" : "default")}
              className="accent-[var(--purple)]"
            />
            Plan Mode
          </label>
        </div>

        <div>
          <label className="block text-[var(--text-muted)] mb-1">Title</label>
          <input
            ref={titleRef}
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Refactor auth middleware"
            className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-focus)]"
          />
        </div>

        {worktree && (
          <div>
            <label className="block text-[var(--text-muted)] mb-1">Base Ref (optional)</label>
            <input
              type="text"
              value={baseRef}
              onChange={(e) => setBaseRef(e.target.value)}
              placeholder="origin/main (leave blank for default)"
              className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-focus)]"
            />
          </div>
        )}

        <div>
          <label className="block text-[var(--text-muted)] mb-1">Initial Prompt (optional)</label>
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe the task for the agent..."
            className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-primary)] font-sans focus:outline-none focus:border-[var(--border-focus)]"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded bg-[var(--accent)] text-[#0b0e14] font-semibold hover:opacity-90 cursor-pointer"
          >
            Launch
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

export const ModelPickerModal: React.FC<{
  readonly open: boolean;
  readonly serverConfig: ServerConfigSnapshot | null;
  readonly thread: ThreadShell | null;
  readonly onClose: () => void;
}> = ({ open, serverConfig, thread, onClose }) => {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setCursor(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const entries: Array<{ providerName: string; selection: ModelSelection; label: string }> = [];
  for (const p of serverConfig?.providers ?? []) {
    if (p.enabled === false) continue;
    for (const m of p.models) {
      entries.push({
        providerName: p.displayName ?? p.instanceId,
        selection: { instanceId: p.instanceId, model: m.id },
        label: m.label ?? m.id,
      });
    }
  }
  const filtered = query.trim()
    ? entries.filter((e) =>
        `${e.providerName} ${e.label} ${e.selection.model}`
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      )
    : entries;

  const clampedCursor = Math.min(cursor, Math.max(0, filtered.length - 1));

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-model-idx="${clampedCursor}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [open, clampedCursor, filtered.length]);

  if (!open) return null;

  const choose = (entry: (typeof filtered)[number] | undefined) => {
    if (!entry || !thread) return;
    onClose();
    void workspaceStore.updateThread(thread.id, { type: "model", modelSelection: entry.selection });
    workspaceStore.pushToast(`Model → ${entry.label}`, "success");
  };

  return (
    <ModalShell
      title="Select Model"
      icon={<Sparkles className="w-4 h-4 text-[var(--purple)]" />}
      onClose={onClose}
    >
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setCursor(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || (e.ctrlKey && (e.key === "j" || e.key === "n"))) {
            e.preventDefault();
            setCursor((c) => Math.min(filtered.length - 1, c + 1));
          } else if (e.key === "ArrowUp" || (e.ctrlKey && (e.key === "k" || e.key === "p"))) {
            e.preventDefault();
            setCursor((c) => Math.max(0, c - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            choose(filtered[clampedCursor]);
          }
        }}
        placeholder="Filter models..."
        className="w-full mb-3 px-2.5 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-focus)]"
      />
      <div ref={listRef} className="space-y-1 max-h-72 overflow-y-auto">
        {filtered.map((entry, idx) => {
          const isCurrent = thread?.modelSelection?.model === entry.selection.model;
          const isSelected = idx === clampedCursor;
          return (
            <button
              key={`${entry.selection.instanceId}-${entry.selection.model}`}
              data-model-idx={idx}
              type="button"
              onMouseEnter={() => setCursor(idx)}
              onClick={() => choose(entry)}
              className={`w-full text-left px-3 py-2 rounded-lg font-mono text-xs flex items-center justify-between cursor-pointer ${
                isSelected
                  ? "bg-[var(--bg-active)] ring-1 ring-[var(--border-focus)]"
                  : "hover:bg-[var(--bg-hover)]"
              }`}
            >
              <div>
                <div className="text-[var(--text-primary)] font-medium">{entry.label}</div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {entry.providerName} · {entry.selection.model}
                </div>
              </div>
              {isCurrent && (
                <span className="px-1.5 py-0.5 rounded bg-[var(--green-soft)] text-[var(--green)] text-[10px]">
                  active
                </span>
              )}
            </button>
          );
        })}
      </div>
    </ModalShell>
  );
};

export const ConnectionModal: React.FC<{
  readonly open: boolean;
  readonly connection: ConnectionState;
  readonly onClose: () => void;
}> = ({ open, connection, onClose }) => {
  const saved = loadSavedRemoteConfig();
  const [url, setUrl] = useState(saved.httpBaseUrl);
  const [token, setToken] = useState(saved.token);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const desktopBootstrap = detectDesktopBootstrap();

  if (!open) return null;

  const connectRemote = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await workspaceStore.connectRemote(url, token);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      title="T3 Code Server Connection"
      icon={<Plug className="w-4 h-4 text-[var(--accent)]" />}
      onClose={onClose}
    >
      <div className="space-y-4 text-xs font-mono">
        <div className="p-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border)] flex items-center justify-between">
          <div>
            <div className="text-[var(--text-muted)] text-[10px] uppercase">Status</div>
            <div className="text-[var(--text-primary)] mt-0.5">
              {connection.status === "connected"
                ? `Connected (${connection.mode}): ${connection.label}`
                : connection.status === "error"
                  ? `Error: ${connection.message}`
                  : connection.status}
            </div>
          </div>
          {desktopBootstrap && (
            <button
              type="button"
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await workspaceStore.connectDesktop(
                    desktopBootstrap.httpBaseUrl,
                    desktopBootstrap.wsBaseUrl,
                    desktopBootstrap.bootstrapToken,
                    desktopBootstrap.label ?? "T3 Code Desktop",
                  );
                  onClose();
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                } finally {
                  setBusy(false);
                }
              }}
              className="px-2.5 py-1 rounded bg-[var(--green)] text-[#0b0e14] font-semibold cursor-pointer"
            >
              Reconnect Desktop
            </button>
          )}
        </div>

        <form onSubmit={connectRemote} className="space-y-3">
          <div>
            <label className="block text-[var(--text-muted)] mb-1">T3 Code Server URL</label>
            <input
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="http://127.0.0.1:3773"
              className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-focus)]"
            />
          </div>
          <div>
            <label className="block text-[var(--text-muted)] mb-1">
              Bearer / Pairing Token (optional for local cookie auth)
            </label>
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Paste bearer or one-time pairing token"
              className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-focus)]"
            />
          </div>
          {error && <div className="text-[var(--red)]">{error}</div>}
          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={async () => {
                await workspaceStore.connectDemo();
                onClose();
              }}
              className="px-3 py-1.5 rounded border border-[var(--border)] text-[var(--amber)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              Use Interactive Sandbox
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-3.5 py-1.5 rounded bg-[var(--accent)] text-[#0b0e14] font-semibold disabled:opacity-50 cursor-pointer"
            >
              {busy ? "Connecting..." : "Connect"}
            </button>
          </div>
        </form>

        {window.desktopBridge?.restoreBundledFrontend && (
          <div className="pt-3 border-t border-[var(--border)] flex items-center justify-between">
            <span className="text-[var(--text-muted)] text-[11px]">
              Running inside T3 Code Desktop custom frontend slot
            </span>
            <button
              type="button"
              onClick={() => void window.desktopBridge?.restoreBundledFrontend?.()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Restore Bundled UI
            </button>
          </div>
        )}
      </div>
    </ModalShell>
  );
};

export const RenameThreadModal: React.FC<{
  readonly open: boolean;
  readonly thread: ThreadShell | null;
  readonly onClose: () => void;
}> = ({ open, thread, onClose }) => {
  const [title, setTitle] = useState(thread?.title ?? "");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open && thread) {
      setTitle(thread.title);
      setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 0);
    }
  }, [open, thread]);

  if (!open || !thread) return null;

  return (
    <ModalShell
      title="Rename Thread"
      icon={<GitBranch className="w-4 h-4 text-[var(--accent)]" />}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim()) {
            void workspaceStore.updateThread(thread.id, { type: "rename", title: title.trim() });
          }
          onClose();
        }}
        className="space-y-3 text-xs font-mono"
      >
        <input
          ref={inputRef}
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-focus)]"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded border border-[var(--border)] text-[var(--text-secondary)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-3 py-1 rounded bg-[var(--accent)] text-[#0b0e14] font-semibold cursor-pointer"
          >
            Save
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

export const HelpModal: React.FC<{ readonly open: boolean; readonly onClose: () => void }> = ({
  open,
  onClose,
}) => {
  if (!open) return null;

  return (
    <ModalShell
      title="vi3code — Vim Keybindings & Commands"
      icon={<Keyboard className="w-4 h-4 text-[var(--accent)]" />}
      onClose={onClose}
      wide
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
        {ALL_KEYBINDINGS_REFERENCE.map((section) => (
          <div
            key={section.category}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)]/60 p-3"
          >
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent)] mb-2">
              {section.category}
            </h3>
            <div className="space-y-1.5">
              {section.bindings.map((b) => (
                <div key={`${b.key}-${b.label}`} className="flex items-center justify-between gap-2">
                  <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-status)] border border-[var(--border)] text-[var(--amber)] text-[10.5px] shrink-0">
                    {b.key}
                  </kbd>
                  <span className="text-[var(--text-secondary)] text-right text-[11px]">
                    {b.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </ModalShell>
  );
};
