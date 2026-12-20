import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, FolderPlus, Search, GitBranch, Keyboard, Plug, RotateCcw, Sparkles, X } from "lucide-react";
import type {
  BranchRefInfo,
  ThreadSearchHit,
  ProviderModelOption,
  ConnectionState,
  ModelSelection,
  ProjectShell,
  ServerConfigSnapshot,
  ThreadShell,
} from "../protocol/types";
import { detectDesktopBootstrap } from "../protocol/t3Connection";
import { loadSavedRemoteConfig, workspaceStore } from "../state/store";
import { ALL_KEYBINDINGS_REFERENCE } from "../vim/keyEngine";

interface ModalShellProps {
  readonly title: string;
  readonly icon: React.ReactNode;
  readonly onClose: () => void;
  readonly wide?: boolean;
  readonly helpKeys?: boolean;
  readonly children: React.ReactNode;
}

interface ModalDialogProps extends Pick<ModalShellProps, "title" | "onClose" | "children"> {
  readonly className: string;
  readonly helpBody?: React.RefObject<HTMLDivElement | null>;
}

const ModalDialog: React.FC<ModalDialogProps> = ({ title, onClose, children, className, helpBody }) => {
  const panelRef = useRef<HTMLDivElement>(null);
  // Capture focus before React commits any autoFocus inputs.
  const previousFocusRef = useRef(document.activeElement as HTMLElement | null);

  React.useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      const previous = previousFocusRef.current;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  React.useLayoutEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const help = helpBody && !event.ctrlKey && !event.metaKey && !event.altKey;
      const { key } = event;
      if (key === "Escape" || (help && (key === "q" || key === "?"))) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (help && helpBody.current && ["j", "k", "ArrowDown", "ArrowUp"].includes(key)) {
        event.preventDefault();
        event.stopPropagation();
        helpBody.current.scrollTop += key === "j" || key === "ArrowDown" ? 64 : -64;
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [helpBody, onClose]);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`outline-none flex flex-col max-h-[85vh] ${className}`}
      >
        {children}
      </div>
    </div>
  );
};

const ModalShell: React.FC<ModalShellProps> = ({ title, icon, onClose, wide, helpKeys, children }) => {
  const bodyRef = useRef<HTMLDivElement>(null);
  return (
    <ModalDialog
      title={title}
      onClose={onClose}
      helpBody={helpKeys ? bodyRef : undefined}
      className={`w-full ${wide ? "max-w-3xl" : "max-w-lg"} rounded-xl border border-[var(--border-focus)]/70 bg-[var(--bg-sidebar)] shadow-2xl overflow-hidden`}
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
      <div ref={bodyRef} className="p-4 overflow-y-auto">{children}</div>
    </ModalDialog>
  );
};

// Match the sidebar's project initials and deterministic color assignment.
const projectColors = [
  "bg-amber-500/20 text-amber-300 border-amber-500/30",
  "bg-purple-500/20 text-purple-300 border-purple-500/30",
  "bg-sky-500/20 text-sky-300 border-sky-500/30",
  "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
  "bg-rose-500/20 text-rose-300 border-rose-500/30",
];

function ProjectBadge({ title }: { title: string }) {
  const words = title.split(/[\s_-]+/).filter(Boolean);
  const letters = words.length >= 2 ? words[0][0] + words[1][0] : title.slice(0, 2);
  let hash = 0;
  for (let i = 0; i < title.length; i++) hash = (hash * 31 + title.charCodeAt(i)) | 0;
  return (
    <span className={`w-6 h-6 rounded-md border text-[10px] font-mono font-bold flex items-center justify-center shrink-0 ${projectColors[Math.abs(hash) % projectColors.length]}`}>
      {letters.toUpperCase()}
    </span>
  );
}

function KeyCaps({ keys }: { keys: string }) {
  return (
    <span className="inline-flex items-center gap-1 shrink-0">
      {keys.split(" ").map((key) => (
        <kbd key={key} className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-1 text-[10px] leading-4 text-[var(--text-secondary)]">
          {key}
        </kbd>
      ))}
    </span>
  );
}

function pickerStep(event: React.KeyboardEvent) {
  const ctrl = event.ctrlKey && !event.altKey;
  if (event.key === "ArrowDown" || (ctrl && ["j", "n"].includes(event.key))) return 1;
  if (event.key === "ArrowUp" || (ctrl && ["k", "p"].includes(event.key))) return -1;
  return 0;
}

interface NewThreadProps extends DialogProps {
  readonly defaultWorktree: boolean;
  readonly projects: ReadonlyArray<ProjectShell>;
}

export const NewThreadModal: React.FC<NewThreadProps> = ({ open, ...props }) =>
  open ? <ProjectPicker {...props} /> : null;

function isScratchProject({ title, workspaceRoot }: ProjectShell) {
  return ["scratch", "no project"].includes(title.trim().toLowerCase()) || workspaceRoot.includes("/.t3/scratch");
}

function ProjectPicker({ defaultWorktree, projects, onClose }: Omit<NewThreadProps, "open">) {
  const [worktree, setWorktree] = useState(defaultWorktree);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const activeRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const search = query.trim().toLowerCase();
  const visible = projects.filter((project) =>
    !isScratchProject(project) &&
    `${project.title} ${project.workspaceRoot}`.toLowerCase().includes(search),
  );
  const showScratch = "no project".includes(search) || "scratch".includes(search);
  const rows = showScratch ? [null, ...visible] : visible;
  const active = Math.min(cursor, rows.length - 1);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active, query]);

  function launch(project: ProjectShell | null) {
    onClose();
    if (project) {
      void workspaceStore.launchThread({ projectId: project.id, title: "", worktree });
    } else {
      void workspaceStore.launchScratchThread({ worktree });
    }
  }

  function handleKey(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    const step = pickerStep(event);
    if (event.ctrlKey && event.altKey && event.key.toLowerCase() === "n") {
      launch(null);
    } else if (event.ctrlKey && /^[1-9]$/.test(event.key)) {
      const project = visible[Number(event.key) - 1];
      if (project) launch(project);
    } else if (step && rows.length) {
      searchRef.current?.focus({ preventScroll: true });
      setCursor((active + step + rows.length) % rows.length);
    } else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      if (active >= 0) launch(rows[active]);
    } else if (event.key === "Backspace" && !query) {
      onClose();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <ModalDialog
      title="New thread"
      onClose={onClose}
      className="max-w-lg w-full rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl overflow-hidden"
    >
      <div onKeyDown={handleKey} className="flex flex-col min-h-0">
        <div className="flex items-center gap-2 px-3 py-3 border-b border-[var(--border)]">
          <button type="button" aria-label="Back" onClick={onClose} className="p-1 rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer">
            <ArrowLeft size={16} />
          </button>
          <input
            ref={searchRef}
            autoFocus
            aria-label="Search projects"
            placeholder="Search..."
            value={query}
            onChange={(event) => { setQuery(event.target.value); setCursor(0); }}
            className="min-w-0 flex-1 bg-transparent outline-none text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>
        <div className="px-2 py-2 max-h-80 overflow-y-auto">
          <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)]">Projects</div>
          {rows.map((project, index) => {
            const number = index + (showScratch ? 0 : 1);
            return (
              <button
                key={project?.id ?? "no-project"}
                type="button"
                ref={index === active ? activeRef : undefined}
                onClick={() => launch(project)}
                onFocus={() => setCursor(index)}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left cursor-pointer ${index === active ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]"}`}
              >
                {project ? <ProjectBadge title={project.title.trim()} /> : (
                  <span className="w-6 h-6 rounded-md border border-dashed border-[var(--text-muted)]/60 shrink-0" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium text-[var(--text-primary)]">{project?.title ?? "No project"}</span>
                  {project && (
                    <span className="block truncate text-[11.5px] text-[var(--text-muted)]">
                      {worktree ? "Worktree" : "Local"} · {project.workspaceRoot}
                    </span>
                  )}
                </span>
                {number <= 9 && <KeyCaps keys={project ? `Ctrl ${number}` : "Ctrl Alt N"} />}
              </button>
            );
          })}
          {!rows.length && <p className="p-3 text-xs text-[var(--text-muted)]">No matching projects</p>}
        </div>
        <div className="px-3 py-2 border-t border-[var(--border)] bg-[var(--bg-sidebar)]/70 flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
          <div className="flex flex-wrap gap-x-2 gap-y-1">
            <span><KeyCaps keys="↑ ↓" /> Navigate</span>
            <span><KeyCaps keys="Enter" /> Select</span>
            <span><KeyCaps keys="Backspace" /> Back</span>
            <span><KeyCaps keys="Esc" /> Back</span>
          </div>
          <button
            type="button"
            aria-label="Use worktree"
            aria-pressed={worktree}
            onClick={() => setWorktree(!worktree)}
            className="ml-auto rounded-full border border-[var(--border)] px-2 py-1 bg-[var(--bg-elevated)] text-[var(--text-primary)] aria-pressed:text-[var(--accent)] cursor-pointer"
          >
            {worktree ? "Worktree" : "Local"}
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}

function normalizeOptions(raw: unknown): Record<string, unknown> {
  if (Array.isArray(raw)) {
    return Object.fromEntries(raw.filter((item) => typeof item?.id === "string" && "value" in item)
      .map(({ id, value }) => [id, value]));
  }
  return raw && typeof raw === "object" ? { ...raw } : {};
}

function optionChoices(option: ProviderModelOption, selected: unknown) {
  if (option.type === "boolean" || option.values?.some((v) => typeof v === "boolean")) {
    const on = selected === true;
    return [{ value: !on, label: on ? "On" : "Off", description: undefined, pressed: on }];
  }
  if (option.options?.length) {
    return option.options.map(({ id, label, description }) => ({ value: id, label, description, pressed: selected === id }));
  }
  return (option.values ?? []).map((value) => ({
    value, label: String(value), description: undefined, pressed: selected === value,
  }));
}

const modelPill =
  "rounded-full border px-2.5 py-1 text-[11px] cursor-pointer bg-[var(--bg-elevated)] border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:border-[var(--accent)] aria-pressed:text-[var(--accent)] aria-pressed:font-medium disabled:opacity-40";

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

  const [draft, setDraft] = useState<Record<string, Record<string, unknown>>>({});
  useEffect(() => setDraft({}), [open, thread?.id]);
  const entries: Array<{
    key: string;
    options?: readonly ProviderModelOption[];
    providerName: string;
    selection: ModelSelection;
    label: string;
  }> = [];
  for (const p of serverConfig?.providers ?? []) {
    if (p.enabled === false) continue;
    for (const m of p.models) {
      const key = JSON.stringify([p.instanceId, m.id]);
      const current = thread?.modelSelection;
      const same = current?.model === m.id && (current.instanceId ?? thread?.providerInstanceId) === p.instanceId;
      const options = same ? normalizeOptions(current?.options) : {};
      for (const opt of m.options ?? []) {
        const value = options[opt.id] ?? opt.currentValue ?? opt.default;
        if (value !== undefined) options[opt.id] = value;
      }
      Object.assign(options, draft[key]);
      entries.push({
        key,
        options: m.options,
        providerName: p.displayName ?? p.instanceId,
        selection: { instanceId: p.instanceId, model: m.id, options },
        label: m.label ?? m.id,
      });
    }
  }
  const filtered = query.trim()
    ? entries.filter((e) =>
        `${e.providerName} ${e.label} ${e.selection.model}`.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : entries;

  const clampedCursor = Math.min(cursor, Math.max(0, filtered.length - 1));

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-model-idx="${clampedCursor}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [open, clampedCursor, filtered.length]);

  if (!open) return null;

  const selected = filtered[clampedCursor];
  const provider = serverConfig?.providers.find((p) => p.instanceId === selected?.selection.instanceId);
  const modes = provider?.supportedRuntimeModes ?? (["full-access", "auto", "auto-accept-edits", "approval-required"] as const);

  const apply = () => {
    if (!selected || !thread) return;
    onClose();
    void workspaceStore.updateThread(thread.id, { type: "model", modelSelection: selected.selection });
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
          if (e.nativeEvent.isComposing) return;
          const step = pickerStep(e);
          if (step) {
            e.preventDefault();
            setCursor(Math.max(0, Math.min(filtered.length - 1, clampedCursor + step)));
          } else if (e.key === "Enter") {
            e.preventDefault();
            apply();
          }
        }}
        aria-label="Filter models"
        placeholder="Filter models..."
        className="w-full mb-3 px-2.5 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-focus)]"
      />
      <div ref={listRef} className="max-h-60 overflow-y-auto space-y-1 pr-0.5">
        {filtered.map((entry, idx) => {
          const isCurrent =
            thread?.modelSelection?.model === entry.selection.model &&
            (thread.modelSelection.instanceId ?? thread.providerInstanceId) === entry.selection.instanceId;
          return (
            <button
              key={entry.key}
              data-model-idx={idx}
              type="button"
              aria-pressed={idx === clampedCursor}
              onClick={() => {
                setCursor(idx);
                inputRef.current?.focus({ preventScroll: true });
              }}
              className={`w-full min-w-0 text-left px-3 py-2 rounded-lg flex items-center justify-between gap-3 transition-colors cursor-pointer border text-sm focus-visible:outline-none focus-visible:border-[var(--border-focus)] ${
                idx === clampedCursor
                  ? "bg-[var(--bg-active)] border-[var(--border-focus)]"
                  : "border-transparent hover:bg-[var(--bg-hover)]"
              }`}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-[var(--text-primary)]">{entry.label}</span>
                <span className="block truncate text-[11px] text-[var(--text-muted)]">
                  {entry.providerName} · {entry.selection.model}
                </span>
              </span>
              {isCurrent && (
                <span className="shrink-0 flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] font-mono">
                  Active
                </span>
              )}
            </button>
          );
        })}
        {!selected && <p className="p-3 text-xs text-[var(--text-muted)]">No matching models</p>}
      </div>
      {!!selected?.options?.length && (
        <div className="mt-3 pt-3 border-t border-[var(--border)] space-y-2">
          {selected.options.map((option) => (
            <div key={option.id} className="flex items-baseline flex-wrap gap-2">
              <span className="w-28 text-xs text-[var(--text-secondary)]">{option.label ?? option.id}</span>
              <div className="flex flex-1 flex-wrap gap-1.5">
                {optionChoices(option, selected.selection.options?.[option.id]).map(({ value, label, description, pressed }) => (
                  <button
                    key={String(value)}
                    type="button"
                    className={modelPill}
                    title={description}
                    aria-pressed={pressed}
                    onClick={() => {
                      setDraft((prev) => ({
                        ...prev,
                        [selected.key]: { ...prev[selected.key], [option.id]: value },
                      }));
                      inputRef.current?.focus({ preventScroll: true });
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="mt-3 border-t border-[var(--border)] pt-3 text-xs">
        <div className="flex items-center justify-between mb-2">
          {selected && modes.length > 0 && <span className="text-[var(--text-secondary)]">Runtime Mode</span>}
          <button
            type="button"
            disabled={!thread || !selected}
            className="ml-auto px-3 py-2 rounded-lg bg-[var(--accent)] text-[var(--bg-status)] font-semibold cursor-pointer disabled:opacity-40"
            onClick={apply}
          >
            Apply model ↵
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {selected && modes.map((mode) => (
            <button
              key={mode}
              type="button"
              className={modelPill}
              disabled={!thread}
              aria-pressed={thread?.runtimeMode === mode}
              onClick={() => thread && void workspaceStore.updateThread(thread.id, { type: "runtimeMode", mode })}
            >
              {mode}
            </button>
          ))}
        </div>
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

  const initializedForId = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      initializedForId.current = null;
    } else if (thread && initializedForId.current !== thread.id) {
      initializedForId.current = thread.id;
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
      helpKeys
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
                  <span className="text-[var(--text-secondary)] text-right text-[11px]">{b.label}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </ModalShell>
  );
};

const field =
  "min-w-0 w-full rounded px-3 py-2 border border-[var(--border)] bg-[var(--bg-elevated)] focus:border-[var(--border-focus)] outline-none";
const pill =
  "text-[11px] px-2 py-1 rounded bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent)] disabled:opacity-40 cursor-pointer";
interface DialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export const AddProjectModal: React.FC<DialogProps> = ({ open, onClose }) => {
  const [create, setCreate] = useState(false);
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  useEffect(() => {
    setCreate(false);
    setName("");
    setPath("");
  }, [open]);
  if (!open) return null;
  const valid = create ? name.trim() : path.trim();
  return (
    <ModalShell title="Add project" icon={<FolderPlus size={15} />} onClose={onClose}>
      <form
        className="space-y-3 font-mono text-xs"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          if (create) void workspaceStore.createNewProject(name.trim());
          else void workspaceStore.addProject(path.trim(), name.trim() || undefined);
          onClose();
        }}
      >
        <div className="flex gap-2">
          {["Open Existing Folder", "Create New Project"].map((label, i) => (
            <button
              key={label}
              type="button"
              className={pill}
              aria-pressed={create === !!i}
              onClick={() => setCreate(!!i)}
            >
              {label}
            </button>
          ))}
        </div>
        {!create && (
          <div className="flex gap-2">
            <input
              autoFocus
              className={field}
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder="Workspace folder path"
            />
            {window.desktopBridge?.pickFolder && (
              <button
                className={pill}
                type="button"
                onClick={async () => {
                  try {
                    const picked = await window.desktopBridge?.pickFolder?.({ initialPath: path || undefined });
                    if (picked) setPath(picked);
                  } catch (err) {
                    workspaceStore.pushToast(String(err), "error");
                  }
                }}
              >
                Browse
              </button>
            )}
          </div>
        )}
        <input
          key={String(create)}
          autoFocus={create}
          className={field}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={create ? "Project name" : "Optional title"}
        />
        <button className={pill} disabled={!valid}>
          {create ? "Create project" : "Open folder"}
        </button>
      </form>
    </ModalShell>
  );
};

function SearchList<T>({
  load,
  render,
  choose,
  placeholder,
  controls,
  split = false,
  disabled = false,
}: {
  load: (query: string) => Promise<readonly T[]>;
  render: (item: T) => React.ReactNode;
  choose: (item: T, split: boolean) => void;
  placeholder: string;
  controls?: (query: string) => React.ReactNode;
  split?: boolean;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<readonly T[]>([]);
  const [cursor, setCursor] = useState(0);
  const [status, setStatus] = useState("");
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let alive = true;
    setRows([]);
    setCursor(0);
    if (split && !query.trim()) {
      setStatus("");
      return;
    }
    setStatus("Searching…");
    const timer = setTimeout(() => {
      load(query.trim())
        .then((items) => {
          if (alive) {
            setRows(items);
            setStatus(items.length ? "" : "No matches");
          }
        })
        .catch((err) => {
          if (alive) setStatus(String(err));
        });
    }, 180);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, load, split]);
  useEffect(() => selected.current?.scrollIntoView({ block: "nearest" }), [cursor, rows]);
  return (
    <div className="space-y-2 font-mono text-xs">
      <input
        className={field}
        placeholder={placeholder}
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          const delta =
            e.key === "ArrowDown" || (e.ctrlKey && e.key === "j")
              ? 1
              : e.key === "ArrowUp" || (e.ctrlKey && e.key === "k")
                ? -1
                : 0;
          if (delta) {
            e.preventDefault();
            setCursor((c) => Math.max(0, Math.min(rows.length - 1, c + delta)));
          } else if (e.key === "Enter" || (split && e.ctrlKey && e.key === "v")) {
            e.preventDefault();
            if (rows[cursor] && !disabled) choose(rows[cursor], e.key === "v");
          }
        }}
      />
      {controls?.(query.trim())}
      {status && <p role="status">{status}</p>}
      <div className="max-h-[48vh] overflow-y-auto">
        {rows.map((item, i) => (
          <button
            key={i}
            disabled={disabled}
            ref={cursor === i ? selected : null}
            className={`block w-full text-left px-3 py-2 rounded hover:bg-[var(--bg-hover)] ${cursor === i ? "bg-[var(--bg-active)] text-[var(--accent)]" : ""}`}
            onClick={() => choose(item, false)}
          >
            {render(item)}
          </button>
        ))}
      </div>
      <p className="text-[var(--text-muted)]">↑ ↓ navigate · Enter {split ? "open · Ctrl+v split" : "switch"}</p>
    </div>
  );
}

export const ThreadSearchModal: React.FC<DialogProps> = ({ open, onClose }) => {
  const backend = workspaceStore.getBackend();
  const load = React.useCallback(async (query: string): Promise<readonly ThreadSearchHit[]> => {
    const q = query.trim().slice(0, 200);
    if (!q) return [];
    const { threads, archivedThreads } = workspaceStore.getState();
    const shells = [...threads, ...archivedThreads];
    if (q.length < 2) {
      const needle = q.toLowerCase();
      return shells.filter((t) => t.title.toLowerCase().includes(needle) || t.branch?.toLowerCase().includes(needle))
        .map(({ id, title, branch }) => ({ threadId: id, title, branch }));
    }
    const byId = new Map(shells.map((t) => [t.id, t]));
    const hits = await backend?.searchThreads(q) ?? [];
    return hits.map((hit) => {
      const shell = byId.get(hit.threadId);
      return {
        ...hit,
        title: hit.title?.trim() || shell?.title || hit.threadId,
        branch: hit.branch?.trim() || shell?.branch,
      };
    });
  }, [backend]);
  if (!open) return null;
  return (
    <ModalShell title="Search all threads" icon={<Search size={15} />} onClose={onClose}>
      <SearchList<ThreadSearchHit>
        split
        placeholder="Search titles and messages…"
        controls={(q) => q.length === 1 && (
          <p className="text-[var(--text-muted)]">Type at least 2 characters to search full message history</p>
        )}
        load={load}
        choose={(hit, split) => {
          onClose();
          workspaceStore.openThread(hit.threadId, { split, focus: true });
        }}
        render={(hit) => (
          <>
            <div className="truncate">
              {hit.title} <span className="text-[var(--cyan)]">{hit.branch}</span>
            </div>
            <div className="text-[var(--text-muted)] line-clamp-2 break-words">{hit.snippet?.trim()}</div>
          </>
        )}
      />
    </ModalShell>
  );
};

export const GitBranchModal: React.FC<DialogProps & { readonly cwd: string }> = ({ open, cwd, onClose }) => {
  const backend = workspaceStore.getBackend();
  const [busy, setBusy] = useState(false);
  const load = React.useCallback(
    (q: string) => backend?.listBranches(cwd, q) ?? Promise.resolve([]),
    [backend, cwd],
  );
  if (!open || !backend) return null;
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      if (workspaceStore.getState().activeModal === "git-branch") onClose();
    } catch (err) {
      workspaceStore.pushToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <ModalShell title="Git branches" icon={<GitBranch size={15} />} onClose={onClose}>
      <SearchList<BranchRefInfo>
        disabled={busy}
        placeholder="Filter branches or type a new name…"
        load={load}
        render={(b) => (
          <span>
            {b.current ? "✓ " : ""}
            {b.name}
            {b.isRemote ? " · remote" : ""}
          </span>
        )}
        choose={(b) => (b.current ? onClose() : void run(() => backend.switchBranch(cwd, b.name)))}
        controls={(q) => (
          <div className="flex gap-2">
            <button
              className={pill}
              disabled={busy || !q}
              onClick={() => void run(() => backend.createBranch(cwd, q))}
            >
              Create &amp; Switch Branch
            </button>
            <button className={pill} disabled={busy} onClick={() => void run(() => backend.gitPull(cwd))}>
              Pull
            </button>
          </div>
        )}
      />
    </ModalShell>
  );
};
