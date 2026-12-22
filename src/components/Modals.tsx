import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronUp,
  FolderGit2,
  FolderPlus,
  GitBranch,
  Keyboard,
  Plug,
  Plus,
  RotateCcw,
  Search,
  Shield,
  Star,
  Tag,
  X,
} from "lucide-react";
import type {
  BranchRefInfo,
  ConnectionState,
  ModelSelection,
  ProjectShell,
  ProviderModelOption,
  RuntimeMode,
  ServerConfigSnapshot,
  ServerProviderInfo,
  ThreadGroup,
  ThreadSearchHit,
  ThreadShell,
  ThreadWorkspaceDestination,
} from "../protocol/types";
import { ThreadGroupBadgeIcon } from "./ThreadGroupModal";
import { detectDesktopBootstrap } from "../protocol/t3Connection";
import { RUNTIME_MODE_LABELS, loadSavedRemoteConfig, workspaceStore } from "../state/store";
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
      if (panel && !panel.contains(document.activeElement)) {
        const field = panel.querySelector<HTMLElement>("input:not([disabled],[type=hidden]), textarea:not([disabled])");
        (field ?? panel).focus({ preventScroll: true });
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      const previous = previousFocusRef.current;
      if (previous?.isConnected && typeof previous.focus === "function") previous.focus({ preventScroll: true });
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
  readonly group?: ThreadGroup | null;
}

export const NewThreadModal: React.FC<NewThreadProps> = ({ open, ...props }) =>
  open ? <ProjectPicker {...props} /> : null;

function isScratchProject({ title, workspaceRoot }: ProjectShell) {
  return ["scratch", "no project"].includes((title ?? "").trim().toLowerCase()) || (workspaceRoot ?? "").includes("/.t3/scratch");
}

function ProjectPicker({ defaultWorktree, projects, group, onClose }: Omit<NewThreadProps, "open">) {
  const [override, setWorktree] = useState<boolean|undefined>(defaultWorktree || undefined);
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
  const config=workspaceStore.getState().serverConfig;
  const useWorktree=(p:ProjectShell|null)=>override ?? ((config?.projectDefaults?.[p?.id ?? ""]?.defaultThreadEnvMode ?? p?.defaultThreadEnvMode ?? config?.defaults?.defaultThreadEnvMode)==="worktree");
  const worktree=useWorktree(rows[active]);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active, query]);

  function launch(project: ProjectShell | null) {
    onClose();
    const worktree=useWorktree(project);
    if (project) {
      void workspaceStore.launchThread({
        projectId: project.id,
        title: "",
        worktree,
        ...(group ? { group } : {}),
      });
    } else {
      void workspaceStore.launchScratchThread({
        worktree,
        ...(group ? { group } : {}),
      });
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
          {group && (
            <div className="mx-1.5 mb-2 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--accent-soft)] border border-[var(--border)] text-[12px]">
              <ThreadGroupBadgeIcon icon={group.icon} size={13} />
              <span className="text-[var(--text-muted)]">Adding to group:</span>
              <span className="font-medium text-[var(--text-primary)] truncate">{group.name}</span>
            </div>
          )}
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
                      {useWorktree(project) ? "Worktree" : "Local"} · {project.workspaceRoot}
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

const FAVORITE_MODELS_STORAGE_KEY = "vi3code.favoriteModels.v1";

type FavoriteOverrideMap = Record<string, boolean>;

function loadFavoriteOverrides(): FavoriteOverrideMap {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(FAVORITE_MODELS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? (parsed as FavoriteOverrideMap) : {};
  } catch {
    return {};
  }
}

function saveFavoriteOverrides(map: FavoriteOverrideMap): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(FAVORITE_MODELS_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {}
}

function shortModelName(label: string): string {
  const cleaned = label.replace(/^(Gemini|Claude|GPT|OpenAI|Anthropic)\s+/i, "").trim();
  return cleaned || label;
}

export const ProviderGlyph: React.FC<{
  readonly providerId: string;
  readonly driverKind?: string;
  readonly label?: string;
  readonly size?: number;
}> = ({ providerId, driverKind, label, size = 16 }) => {
  const key = `${driverKind ?? ""} ${providerId} ${label ?? ""}`.toLowerCase();
  if (key.includes("antigravity") || key.includes("gemini") || key.includes("google")) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="shrink-0" aria-hidden="true">
        <defs>
          <linearGradient id="vi-agy-grad" x1="4" y1="20" x2="20" y2="4" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#3b82f6" />
            <stop offset="50%" stopColor="#8b5cf6" />
            <stop offset="100%" stopColor="#38bdf8" />
          </linearGradient>
        </defs>
        <path
          d="M5 19.5C7.6 12.2 9.9 4.5 12 4.5C14.1 4.5 16.4 12.2 19 19.5C16.2 16.6 14 14.8 12 14.8C10 14.8 7.8 16.6 5 19.5Z"
          fill="url(#vi-agy-grad)"
        />
      </svg>
    );
  }
  if (key.includes("claude") || key.includes("anthropic")) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="shrink-0" aria-hidden="true">
        <path
          d="M12 2.5V21.5M2.5 12H21.5M5.3 5.3L18.7 18.7M18.7 5.3L5.3 18.7M8.4 3.4L15.6 20.6M20.6 8.4L3.4 15.6"
          stroke="#e57d55"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (key.includes("codex") || key.includes("openai") || key.includes("astra") || key.includes("gpt")) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="shrink-0" aria-hidden="true">
        <circle cx="12" cy="12" r="8.2" stroke="currentColor" strokeWidth="1.6" strokeOpacity="0.85" />
        <path
          d="M12 3.8C14.8 5.4 16.4 8.5 16 12C15.6 15.5 13 18.4 9.5 19.4M12 20.2C9.2 18.6 7.6 15.5 8 12C8.4 8.5 11 5.6 14.5 4.6M4.8 8.2C7.8 7.6 11.4 8.4 14.3 10.6C17.2 12.8 18.6 15.8 18.2 18.2M19.2 15.8C16.2 16.4 12.6 15.6 9.7 13.4C6.8 11.2 5.4 8.2 5.8 5.8"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeOpacity="0.75"
        />
      </svg>
    );
  }
  const letters = (label || providerId).slice(0, 2).toUpperCase();
  return (
    <span className="w-4 h-4 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[9px] font-mono font-bold inline-flex items-center justify-center shrink-0 text-[var(--text-secondary)]">
      {letters}
    </span>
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
  const [focusPane, setFocusPane] = useState<"models" | "options">("models");
  const [optionCursor, setOptionCursor] = useState(0);
  const [activeTab, setActiveTab] = useState<string>("favorites");
  const [favoriteOverrides, setFavoriteOverrides] = useState<FavoriteOverrideMap>(() => loadFavoriteOverrides());
  const [runtimeMenuOpen, setRuntimeMenuOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, Record<string, unknown>>>({});
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const optionsRef = useRef<HTMLDivElement | null>(null);

  const enabledProviders: ServerProviderInfo[] = (serverConfig?.providers ?? []).filter(
    (p) => p.enabled !== false && Array.isArray(p.models) && p.models.length > 0,
  );

  const serverFavoriteSet = new Set(
    (serverConfig?.favoriteModels ?? []).map((f) => JSON.stringify([f.provider, f.model])),
  );

  const isFavorite = (instanceId: string, modelId: string, modelFlag?: boolean) => {
    const key = JSON.stringify([instanceId, modelId]);
    if (Object.prototype.hasOwnProperty.call(favoriteOverrides, key)) {
      return Boolean(favoriteOverrides[key]);
    }
    return Boolean(modelFlag || serverFavoriteSet.has(key));
  };

  type ModelEntry = {
    key: string;
    providerId: string;
    driverKind?: string;
    providerName: string;
    options?: readonly ProviderModelOption[];
    selection: ModelSelection;
    label: string;
    favorite: boolean;
  };

  const allEntries: ModelEntry[] = [];
  for (const p of enabledProviders) {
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
      allEntries.push({
        key,
        providerId: p.instanceId,
        driverKind: p.driverKind,
        providerName: p.displayName ?? p.instanceId,
        options: m.options,
        selection: { instanceId: p.instanceId, model: m.id, options },
        label: m.label ?? m.id,
        favorite: isFavorite(p.instanceId, m.id, m.favorite),
      });
    }
  }

  const favoriteEntries = allEntries.filter((e) => e.favorite);
  const railTabs = ["favorites", ...enabledProviders.map((p) => p.instanceId)];

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setDraft({});
    setFocusPane("models");
    setOptionCursor(0);
    setRuntimeMenuOpen(false);
    // Open on Favorites when the user has favorites, otherwise the current thread's provider
    const initialTab =
      favoriteEntries.length > 0
        ? "favorites"
        : enabledProviders.find(
            (p) => p.instanceId === (thread?.modelSelection?.instanceId ?? thread?.providerInstanceId),
          )?.instanceId ?? enabledProviders[0]?.instanceId ?? "favorites";
    setActiveTab(initialTab);
    const listForInitial =
      initialTab === "favorites"
        ? favoriteEntries
        : allEntries.filter((e) => e.providerId === initialTab);
    const currentIdx = listForInitial.findIndex(
      (e) =>
        thread?.modelSelection?.model === e.selection.model &&
        (thread.modelSelection.instanceId ?? thread.providerInstanceId) === e.providerId,
    );
    setCursor(currentIdx >= 0 ? currentIdx : 0);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [open, thread?.id]);

  const trimmed = query.trim().toLowerCase();
  const visibleEntries = trimmed
    ? allEntries.filter((e) =>
        `${e.providerName} ${e.label} ${e.selection.model}`.toLowerCase().includes(trimmed),
      )
    : activeTab === "favorites"
      ? favoriteEntries
      : allEntries.filter((e) => e.providerId === activeTab);

  const clampedCursor = Math.min(cursor, Math.max(0, visibleEntries.length - 1));

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-model-idx="${clampedCursor}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [open, clampedCursor, visibleEntries.length, activeTab]);

  useEffect(() => {
    if (!open || focusPane !== "options" || !optionsRef.current) return;
    const el = optionsRef.current.querySelector<HTMLElement>(`[data-option-idx="${optionCursor}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [open, focusPane, optionCursor]);

  if (!open) return null;

  const selected = visibleEntries[clampedCursor] ?? allEntries.find(
    (e) =>
      thread?.modelSelection?.model === e.selection.model &&
      (thread.modelSelection.instanceId ?? thread.providerInstanceId) === e.providerId,
  );
  const selectedProvider = enabledProviders.find((p) => p.instanceId === selected?.providerId);
  const modes: readonly RuntimeMode[] =
    selectedProvider?.supportedRuntimeModes && selectedProvider.supportedRuntimeModes.length > 0
      ? selectedProvider.supportedRuntimeModes
      : (["full-access", "auto", "auto-accept-edits", "approval-required"] as const);

  const applyEntry = (entry: ModelEntry | undefined, overrideOptions?: Record<string, unknown>, closeAfter = true) => {
    if (!entry || !thread) return;
    const selection: ModelSelection = overrideOptions
      ? { ...entry.selection, options: { ...entry.selection.options, ...overrideOptions } }
      : entry.selection;
    if (closeAfter) onClose();
    void workspaceStore.updateThread(thread.id, { type: "model", modelSelection: selection });
  };

  const toggleFavorite = (entry: ModelEntry) => {
    const nextVal = !entry.favorite;
    const updated = { ...favoriteOverrides, [entry.key]: nextVal };
    setFavoriteOverrides(updated);
    saveFavoriteOverrides(updated);
  };

  const cycleRailTab = (direction: 1 | -1) => {
    const idx = railTabs.indexOf(activeTab);
    const next = railTabs[(((idx + direction) % railTabs.length) + railTabs.length) % railTabs.length]!;
    setActiveTab(next);
    setCursor(0);
    setFocusPane("models");
  };

  // Partition options: primary thinking/reasoning option at top, extras below
  const selectedOptions = selected?.options ?? [];
  const primaryOpt =
    selectedOptions.find((o) => o.role === "reasoning" || /reason|think|effort/i.test(o.id)) ??
    selectedOptions[0];
  const extraOpts = selectedOptions.filter((o) => o !== primaryOpt);

  type FlatOptionRow = {
    index: number;
    optId: string;
    value: unknown;
    label: string;
    description?: string;
    pressed: boolean;
  };
  const primaryChoices: FlatOptionRow[] =
    primaryOpt && selected
      ? optionChoices(primaryOpt, selected.selection.options?.[primaryOpt.id]).map((c, i) => ({
          index: i,
          optId: primaryOpt.id,
          ...c,
        }))
      : [];
  let runningOptIdx = primaryChoices.length;
  const extraOptionGroups =
    selected
      ? extraOpts.map((opt) => ({
          opt,
          choices: optionChoices(opt, selected.selection.options?.[opt.id]).map((c) => ({
            index: runningOptIdx++,
            optId: opt.id,
            ...c,
          })),
        }))
      : [];
  const flatOptionRows: FlatOptionRow[] = [
    ...primaryChoices,
    ...extraOptionGroups.flatMap((g) => g.choices),
  ];
  const clampedOptionCursor = Math.min(optionCursor, Math.max(0, flatOptionRows.length - 1));

  const chooseOption = (optId: string, value: unknown, closeAfter: boolean) => {
    if (!selected) return;
    const patch = { [optId]: value };
    setDraft((prev) => ({
      ...prev,
      [selected.key]: { ...prev[selected.key], ...patch },
    }));
    if (closeAfter) {
      applyEntry(selected, patch, true);
      return;
    }
    // Apply immediately if editing the currently active model
    const isActiveModel =
      thread?.modelSelection?.model === selected.selection.model &&
      (thread.modelSelection.instanceId ?? thread.providerInstanceId) === selected.providerId;
    if (isActiveModel) {
      applyEntry(selected, patch, false);
    }
  };

  const focusModelsPane = () => {
    setFocusPane("models");
    inputRef.current?.focus({ preventScroll: true });
  };

  const focusOptionsPane = () => {
    if (!selected || flatOptionRows.length === 0) return;
    const activePrimaryIdx = primaryChoices.findIndex((c) => c.pressed);
    const activeAnyIdx = flatOptionRows.findIndex((c) => c.pressed);
    setOptionCursor(activePrimaryIdx >= 0 ? activePrimaryIdx : activeAnyIdx >= 0 ? activeAnyIdx : 0);
    setFocusPane("options");
    requestAnimationFrame(() => optionsRef.current?.focus({ preventScroll: true }));
  };

  const currentRuntimeMode = (thread?.runtimeMode as RuntimeMode | undefined) ?? modes[0] ?? "full-access";

  return (
    <ModalDialog
      title="Select Model"
      onClose={onClose}
      className="w-full max-w-[600px] rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl overflow-hidden flex flex-col"
    >
      {/* Main 3-Column Body — fixed height prevents modal jumping when hovering between models */}
      <div className="flex h-[min(440px,70vh)]">
        {/* Column 1: Left Provider & Favorites Rail */}
        <div className="w-12 shrink-0 min-h-0 overflow-y-auto border-r border-[var(--border)] bg-[var(--bg-sidebar)]/60 flex flex-col items-center py-2.5 gap-1">
          <button
            type="button"
            title="Favorites"
            onClick={() => {
              setActiveTab("favorites");
              setQuery("");
              setCursor(0);
              inputRef.current?.focus();
            }}
            className={`relative w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              activeTab === "favorites" && !trimmed
                ? "text-[var(--text-primary)] bg-[var(--bg-elevated)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            <Star
              className="w-4 h-4"
              fill={activeTab === "favorites" && !trimmed ? "currentColor" : "none"}
            />
            {activeTab === "favorites" && !trimmed && (
              <span className="absolute right-[-6px] top-1.5 bottom-1.5 w-[2.5px] rounded-full bg-[var(--accent)]" />
            )}
          </button>

          <div className="w-6 h-px bg-[var(--border)] my-1" />

          {enabledProviders.map((p) => {
            const isTabActive = activeTab === p.instanceId && !trimmed;
            return (
              <button
                key={p.instanceId}
                type="button"
                title={p.displayName ?? p.instanceId}
                onClick={() => {
                  setActiveTab(p.instanceId);
                  setQuery("");
                  setCursor(0);
                  inputRef.current?.focus();
                }}
                className={`relative w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  isTabActive
                    ? "text-[var(--text-primary)] bg-[var(--bg-elevated)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <ProviderGlyph providerId={p.instanceId} driverKind={p.driverKind} label={p.displayName} size={17} />
                {isTabActive && (
                  <span className="absolute right-[-6px] top-1.5 bottom-1.5 w-[2.5px] rounded-full bg-[var(--accent)]" />
                )}
              </button>
            );
          })}

          <button
            type="button"
            title="Server & provider connections"
            onClick={() => workspaceStore.setActiveModal("connection")}
            className="mt-auto w-9 h-9 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        {/* Column 2: Search + Model List */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          <div className="px-3.5 pt-2.5 pb-1.5 shrink-0">
            <div className="flex items-center gap-2 pb-1.5 border-b border-[var(--border-focus)]/80">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onFocus={() => setFocusPane("models")}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setCursor(0);
                  setFocusPane("models");
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Tab") {
                    e.preventDefault();
                    cycleRailTab(e.shiftKey ? -1 : 1);
                    return;
                  }
                  const atQueryEnd =
                    !query ||
                    (e.currentTarget.selectionStart === query.length &&
                      e.currentTarget.selectionEnd === query.length);
                  if (
                    ((e.key === "ArrowRight" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && atQueryEnd) ||
                      (e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "l")) &&
                    flatOptionRows.length > 0
                  ) {
                    e.preventDefault();
                    focusOptionsPane();
                    return;
                  }
                  if (e.ctrlKey && !e.altKey && !e.metaKey && /^[1-9]$/.test(e.key)) {
                    const target = favoriteEntries[Number(e.key) - 1];
                    if (target) {
                      e.preventDefault();
                      applyEntry(target);
                    }
                    return;
                  }
                  if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === "s") {
                    e.preventDefault();
                    if (visibleEntries[clampedCursor]) toggleFavorite(visibleEntries[clampedCursor]!);
                    return;
                  }
                  const step = pickerStep(e);
                  if (step) {
                    e.preventDefault();
                    setCursor(Math.max(0, Math.min(visibleEntries.length - 1, clampedCursor + step)));
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    applyEntry(visibleEntries[clampedCursor]);
                  }
                }}
                aria-label="Search models"
                placeholder="Search models..."
                className="flex-1 min-w-0 bg-transparent text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            </div>
          </div>

          <div ref={listRef} className="flex-1 overflow-y-auto px-2 py-1.5 space-y-0.5">
            {visibleEntries.map((entry, idx) => {
              const isCurrent =
                thread?.modelSelection?.model === entry.selection.model &&
                (thread.modelSelection.instanceId ?? thread.providerInstanceId) === entry.providerId;
              const isFocused = idx === clampedCursor;
              const favShortcut =
                activeTab === "favorites" && !trimmed && idx < 9 ? `Ctrl+${idx + 1}` : null;

              return (
                <div
                  key={entry.key}
                  data-model-idx={idx}
                  onMouseEnter={() => {
                    if (focusPane === "models") setCursor(idx);
                  }}
                  onClick={() => applyEntry(entry)}
                  role="button"
                  tabIndex={-1}
                  className={`group w-full min-w-0 px-2.5 py-2 rounded-lg flex items-center gap-2.5 transition-colors cursor-pointer ${
                    isFocused
                      ? focusPane === "models"
                        ? "bg-[var(--bg-active)]"
                        : "bg-[var(--bg-elevated)]/80"
                      : "hover:bg-[var(--bg-hover)]/70"
                  }`}
                >
                  <ProviderGlyph
                    providerId={entry.providerId}
                    driverKind={entry.driverKind}
                    label={entry.providerName}
                    size={16}
                  />
                  <span className="min-w-0 flex-1 flex items-center gap-1.5">
                    <span className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                      {entry.label}
                    </span>
                    {isCurrent && (
                      <Check className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
                    )}
                  </span>

                  <div className="ml-auto flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      title={entry.favorite ? "Remove from Favorites (Ctrl+s)" : "Add to Favorites (Ctrl+s)"}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleFavorite(entry);
                        inputRef.current?.focus({ preventScroll: true });
                      }}
                      className={`p-0.5 rounded transition-opacity cursor-pointer ${
                        entry.favorite
                          ? activeTab === "favorites"
                            ? "opacity-0 group-hover:opacity-100 text-[var(--amber)]"
                            : "opacity-100 text-[var(--amber)]"
                          : "opacity-0 group-hover:opacity-80 text-[var(--text-muted)] hover:text-[var(--amber)]"
                      }`}
                    >
                      <Star className="w-3.5 h-3.5" fill={entry.favorite ? "currentColor" : "none"} />
                    </button>
                    {favShortcut && (
                      <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] font-mono text-[10.5px] text-[var(--text-muted)]">
                        {favShortcut}
                      </kbd>
                    )}
                  </div>
                </div>
              );
            })}

            {visibleEntries.length === 0 && (
              <div className="px-3 py-8 text-center text-xs text-[var(--text-muted)] space-y-1.5">
                {activeTab === "favorites" && !trimmed ? (
                  <>
                    <p>No favorite models yet.</p>
                    <p className="text-[11px]">
                      Pick a provider on the left and click ★ (or press <kbd className="px-1 rounded bg-[var(--bg-elevated)]">Ctrl+s</kbd>) to pin models here.
                    </p>
                  </>
                ) : (
                  <p>No matching models.</p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Column 3: Right Options Panel (Thinking Level / Reasoning / Extras) */}
        <div
          ref={optionsRef}
          tabIndex={-1}
          role="listbox"
          aria-label={primaryOpt?.label ?? "Model options"}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Tab") {
              e.preventDefault();
              cycleRailTab(e.shiftKey ? -1 : 1);
              inputRef.current?.focus({ preventScroll: true });
              return;
            }
            if (
              e.key === "ArrowLeft" ||
              (!e.ctrlKey && !e.altKey && !e.metaKey && (e.key === "h" || e.key === "/")) ||
              (e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "h")
            ) {
              e.preventDefault();
              focusModelsPane();
              return;
            }
            if (e.ctrlKey && !e.altKey && !e.metaKey && /^[1-9]$/.test(e.key)) {
              const target = favoriteEntries[Number(e.key) - 1];
              if (target) {
                e.preventDefault();
                applyEntry(target);
              }
              return;
            }
            if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === "s") {
              e.preventDefault();
              if (selected) toggleFavorite(selected);
              return;
            }
            const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
            const step =
              pickerStep(e) || (plain && e.key === "j" ? 1 : plain && e.key === "k" ? -1 : 0);
            if (step) {
              e.preventDefault();
              setOptionCursor(Math.max(0, Math.min(flatOptionRows.length - 1, clampedOptionCursor + step)));
              return;
            }
            if (e.key === "Home" || (plain && e.key === "g")) {
              e.preventDefault();
              setOptionCursor(0);
              return;
            }
            if (e.key === "End" || (plain && e.key === "G")) {
              e.preventDefault();
              setOptionCursor(Math.max(0, flatOptionRows.length - 1));
              return;
            }
            if (e.key === "Enter" || e.key === " ") {
              const target = flatOptionRows[clampedOptionCursor];
              if (target) {
                e.preventDefault();
                chooseOption(target.optId, target.value, e.key === "Enter");
              }
            }
          }}
          className={`w-[204px] shrink-0 min-h-0 border-l flex flex-col outline-none transition-colors ${
            focusPane === "options"
              ? "border-[var(--border-focus)]/80 bg-[var(--bg-sidebar)]/25"
              : "border-[var(--border)]"
          }`}
        >
          <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-baseline justify-between gap-2 shrink-0">
            <span
              className={`text-[12px] font-medium truncate ${
                focusPane === "options" ? "text-[var(--accent)]" : "text-[var(--text-secondary)]"
              }`}
            >
              {primaryOpt?.label ?? (primaryOpt?.id ? primaryOpt.id : "Options")}
            </span>
            {selected && (
              <span className="text-[11px] text-[var(--text-muted)] truncate shrink-0">
                {shortModelName(selected.label)}
              </span>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-1.5 space-y-2">
            {primaryOpt && selected ? (
              <div className="space-y-0.5">
                {primaryChoices.map(({ index, optId, value, label, description, pressed }) => {
                  const isFocused = focusPane === "options" && index === clampedOptionCursor;
                  return (
                    <button
                      key={String(value)}
                      data-option-idx={index}
                      type="button"
                      role="option"
                      aria-selected={pressed}
                      title={description}
                      onMouseEnter={() => {
                        if (focusPane === "options") setOptionCursor(index);
                      }}
                      onClick={() => {
                        setOptionCursor(index);
                        chooseOption(optId, value, false);
                        inputRef.current?.focus({ preventScroll: true });
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-lg text-left text-[13px] flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isFocused
                          ? "bg-[var(--bg-active)] text-[var(--text-primary)] font-medium ring-1 ring-[var(--border-focus)]/80"
                          : pressed
                            ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/70"
                      }`}
                    >
                      <span className="truncate">{label}</span>
                      {pressed && <Check className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="px-2.5 py-4 text-[11.5px] text-[var(--text-muted)]">
                No extra options for this model.
              </div>
            )}

            {selected && extraOptionGroups.map(({ opt, choices }) => (
              <div key={opt.id} className="pt-2 border-t border-[var(--border)]/70 space-y-1">
                <div className="px-2 text-[10.5px] font-medium text-[var(--text-muted)]">
                  {opt.label ?? opt.id}
                </div>
                <div className="space-y-0.5">
                  {choices.map(({ index, optId, value, label, description, pressed }) => {
                    const isFocused = focusPane === "options" && index === clampedOptionCursor;
                    return (
                      <button
                        key={String(value)}
                        data-option-idx={index}
                        type="button"
                        role="option"
                        aria-selected={pressed}
                        title={description}
                        onMouseEnter={() => {
                          if (focusPane === "options") setOptionCursor(index);
                        }}
                        onClick={() => {
                          setOptionCursor(index);
                          chooseOption(optId, value, false);
                          inputRef.current?.focus({ preventScroll: true });
                        }}
                        className={`w-full px-2.5 py-1 rounded-md text-left text-[12px] flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isFocused
                            ? "bg-[var(--bg-active)] text-[var(--text-primary)] font-medium ring-1 ring-[var(--border-focus)]/80"
                            : pressed
                              ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium"
                              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/70"
                        }`}
                      >
                        <span className="truncate">{label}</span>
                        {pressed && <Check className="w-3 h-3 text-[var(--text-secondary)] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Footer Bar: Key Hints + Runtime Mode Selector */}
      <div className="relative h-10 px-3 border-t border-[var(--border)] bg-[var(--bg-sidebar)]/50 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] shrink-0">
        <div className="flex items-center gap-2.5 truncate">
          <span>
            <kbd className="px-1 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] font-mono text-[10px]">
              Tab
            </kbd>{" "}
            Provider
          </span>
          <span>
            <kbd className="px-1 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] font-mono text-[10px]">
              ←/→
            </kbd>{" "}
            Options
          </span>
          <span>
            <kbd className="px-1 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] font-mono text-[10px]">
              Ctrl+s
            </kbd>{" "}
            Star
          </span>
          <span>
            <kbd className="px-1 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] font-mono text-[10px]">
              Enter
            </kbd>{" "}
            Apply
          </span>
        </div>

        <div className="relative shrink-0">
          <button
            type="button"
            disabled={!thread || modes.length <= 1}
            onClick={() => setRuntimeMenuOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Shield className="w-3.5 h-3.5 opacity-80" />
            <span>{RUNTIME_MODE_LABELS[currentRuntimeMode] ?? currentRuntimeMode}</span>
            {modes.length > 1 && <ChevronUp className="w-3 h-3 opacity-75" />}
          </button>

          {runtimeMenuOpen && modes.length > 1 && (
            <div className="absolute right-0 bottom-full mb-1.5 w-48 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] shadow-2xl py-1 z-30">
              {modes.map((mode) => {
                const active = currentRuntimeMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setRuntimeMenuOpen(false);
                      if (thread) {
                        void workspaceStore.updateThread(thread.id, { type: "runtimeMode", mode });
                      }
                    }}
                    className={`w-full px-3 py-1.5 text-left text-[12px] flex items-center justify-between hover:bg-[var(--bg-hover)] cursor-pointer ${
                      active ? "text-[var(--text-primary)] font-medium" : "text-[var(--text-secondary)]"
                    }`}
                  >
                    <span>{RUNTIME_MODE_LABELS[mode] ?? mode}</span>
                    {active && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </ModalDialog>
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

  useEffect(() => {
    if (!open) return;
    const fresh = loadSavedRemoteConfig();
    setUrl(fresh.httpBaseUrl);
    setToken(fresh.token);
    setError(null);
  }, [open]);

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
      Promise.resolve()
        .then(() => load(query.trim()))
        .then((items) => {
          if (alive) {
            const list = Array.isArray(items) ? items : [];
            setRows(list);
            setStatus(list.length ? "" : "No matches");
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
  useEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" });
  }, [cursor, rows]);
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
          } else if (e.key === "Enter") {
            e.preventDefault();
            const openSplit = split && (e.ctrlKey || e.metaKey || e.shiftKey);
            if (rows[cursor] && !disabled) choose(rows[cursor], openSplit);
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
      <p className="text-[var(--text-muted)]">↑ ↓ navigate · Enter {split ? "open · Ctrl+Enter split" : "switch"}</p>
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
      return shells.filter((t) => (t.title ?? "").toLowerCase().includes(needle) || t.branch?.toLowerCase().includes(needle))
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

export const ThreadTagsModal: React.FC<{
  readonly open: boolean;
  readonly thread: ThreadShell | null;
  readonly allThreads: ReadonlyArray<ThreadShell>;
  readonly onClose: () => void;
}> = ({ open, thread, allThreads, onClose }) => {
  const [input, setInput] = useState("");
  useEffect(() => {
    setInput("");
  }, [open, thread?.id]);
  if (!open || !thread) return null;

  const currentTags = thread.tags ?? [];
  const currentSet = new Set(currentTags);
  const suggestions = [...new Set(allThreads.flatMap((t) => t.tags ?? []))]
    .filter((tag) => !currentSet.has(tag))
    .sort((a, b) => a.localeCompare(b));

  const addTag = (raw: string) => {
    const clean = raw.trim().replace(/^#+/, "");
    if (!clean) return;
    void workspaceStore.setThreadTag(thread.id, clean, true);
    setInput("");
  };

  return (
    <ModalShell title="Thread tags" icon={<Tag size={15} className="text-[var(--accent)]" />} onClose={onClose}>
      <div className="space-y-4 font-mono text-xs">
        <p className="text-[var(--text-muted)] truncate">{thread.title}</p>

        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            addTag(input);
          }}
        >
          <input
            autoFocus
            type="text"
            className={field}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Add a tag (e.g. bug, follow-up)"
          />
          <button
            type="submit"
            disabled={!input.trim()}
            className={`${pill} shrink-0 disabled:opacity-40`}
          >
            Add
          </button>
        </form>

        <div className="space-y-1.5">
          <div className="text-[11px] text-[var(--text-muted)]">Current tags</div>
          {currentTags.length === 0 ? (
            <p className="text-[var(--text-muted)]/75 text-[11px]">No tags yet.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {currentTags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--accent-soft)] border border-[var(--accent)]/40 text-[var(--accent)] text-[11px]"
                >
                  <span>#{tag}</span>
                  <button
                    type="button"
                    aria-label={`Remove tag ${tag}`}
                    onClick={() => void workspaceStore.setThreadTag(thread.id, tag, false)}
                    className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--accent)]/80 hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {suggestions.length > 0 && (
          <div className="space-y-1.5 pt-2 border-t border-[var(--border)]">
            <div className="text-[11px] text-[var(--text-muted)]">Quick add</div>
            <div className="flex flex-wrap gap-1.5">
              {suggestions.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => addTag(tag)}
                  className="px-2 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] text-[11px] cursor-pointer transition-colors"
                >
                  + #{tag}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
};

export const MoveWorkspaceModal: React.FC<{
  readonly open: boolean;
  readonly thread: ThreadShell | null;
  readonly projects: ReadonlyArray<ProjectShell>;
  readonly onClose: () => void;
}> = ({ open, thread, projects, onClose }) => {
  const [cursor, setCursor] = useState(0);
  const [customPath, setCustomPath] = useState("");
  const [busy, setBusy] = useState(false);
  const activeRef = useRef<HTMLButtonElement | null>(null);

  const nonScratchProjects = projects.filter((p) => !isScratchProject(p));
  type RowOption =
    | { readonly kind: "project"; readonly project: ProjectShell; readonly target: ThreadWorkspaceDestination }
    | { readonly kind: "scratch"; readonly target: ThreadWorkspaceDestination };
  const options: RowOption[] = [
    ...nonScratchProjects.map((project) => ({
      kind: "project" as const,
      project,
      target: { type: "project", projectId: project.id } as const,
    })),
    { kind: "scratch" as const, target: { type: "scratch" } as const },
  ];

  useEffect(() => {
    if (!open || !thread) return;
    setCustomPath("");
    setBusy(false);
    const currentIdx = options.findIndex(
      (opt) => opt.kind === "project" && opt.project.id === thread.projectId,
    );
    setCursor(currentIdx >= 0 ? currentIdx : 0);
  }, [open, thread?.id]);

  const clampedCursor = Math.min(cursor, Math.max(0, options.length - 1));
  useEffect(() => {
    if (!open) return;
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [open, clampedCursor]);

  if (!open || !thread) return null;

  const move = async (target: ThreadWorkspaceDestination) => {
    if (busy) return;
    setBusy(true);
    try {
      await workspaceStore.moveThreadWorkspace(thread.id, target);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.target instanceof HTMLInputElement) return;
    const step = pickerStep(e);
    if (step && options.length > 0) {
      e.preventDefault();
      setCursor((clampedCursor + step + options.length) % options.length);
    } else if (e.key === "Enter" && options[clampedCursor]) {
      e.preventDefault();
      void move(options[clampedCursor]!.target);
    }
  };

  return (
    <ModalShell
      title="Move to project"
      icon={<FolderGit2 size={15} className="text-[var(--accent)]" />}
      onClose={onClose}
    >
      <div className="space-y-3 font-mono text-xs" onKeyDown={handleKeyDown}>
        <p className="text-[var(--text-muted)] truncate">{thread.title}</p>

        <div className="max-h-64 overflow-y-auto space-y-1">
          {options.map((opt, idx) => {
            const isCurrent =
              opt.kind === "project"
                ? opt.project.id === thread.projectId
                : nonScratchProjects.every((p) => p.id !== thread.projectId);
            const isActive = idx === clampedCursor;
            return (
              <button
                key={opt.kind === "project" ? opt.project.id : "scratch"}
                type="button"
                ref={isActive ? activeRef : undefined}
                disabled={busy}
                onMouseEnter={() => setCursor(idx)}
                onClick={() => void move(opt.target)}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer disabled:opacity-50 ${
                  isActive
                    ? "bg-[var(--bg-active)] ring-1 ring-[var(--border-focus)]"
                    : "hover:bg-[var(--bg-hover)]"
                }`}
              >
                {opt.kind === "project" ? (
                  <ProjectBadge title={opt.project.title.trim()} />
                ) : (
                  <span className="w-6 h-6 rounded-md border border-dashed border-[var(--text-muted)]/60 shrink-0" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                    {opt.kind === "project" ? opt.project.title : "No project (Scratch)"}
                  </span>
                  {opt.kind === "project" && (
                    <span className="block truncate text-[10.5px] text-[var(--text-muted)]">
                      {opt.project.workspaceRoot}
                    </span>
                  )}
                </span>
                {isCurrent && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                    Current
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <form
          className="pt-2 border-t border-[var(--border)] flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const clean = customPath.trim();
            if (!clean) return;
            void move({ type: "directory", path: clean });
          }}
        >
          <input
            type="text"
            className={field}
            value={customPath}
            onChange={(e) => setCustomPath(e.target.value)}
            onKeyDown={(e) => {
              const step = pickerStep(e);
              if (step && options.length > 0) {
                e.preventDefault();
                setCursor((clampedCursor + step + options.length) % options.length);
              }
            }}
            placeholder="Or move to directory path…"
          />
          <button
            type="submit"
            disabled={busy || !customPath.trim()}
            className={`${pill} shrink-0 disabled:opacity-40`}
          >
            Move
          </button>
        </form>

        <div className="pt-2 border-t border-[var(--border)] flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await workspaceStore.createProjectFromThread(thread.id);
                onClose();
              } finally {
                setBusy(false);
              }
            }}
            className={`${pill} inline-flex items-center gap-1.5`}
          >
            <FolderPlus size={13} />
            <span>Create new project from this thread</span>
          </button>
          <span className="text-[10px] text-[var(--text-muted)]">↑ ↓ Enter</span>
        </div>
      </div>
    </ModalShell>
  );
};
