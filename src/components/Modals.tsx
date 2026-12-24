import { inputDirection } from "../vim/navigation";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CornerLeftUp,
  Folder,
  FolderGit2,
  FolderPlus,
  GitBranch,
  Keyboard,
  LoaderCircle,
  Plug,
  Plus,
  RotateCcw,
  Search,
  Shield,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type {
  BranchRefInfo,
  ConnectionState,
  FilesystemBrowseEntry,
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
import { ThreadGroupBadgeIcon } from "./ThreadGroupBadgeIcon";
import { ProviderGlyph } from "./ProviderGlyph";
export { ProviderGlyph };
import { detectDesktopBootstrap } from "../protocol/t3Connection";
import { RUNTIME_MODE_LABELS, loadSavedRemoteConfig, workspaceStore } from "../state/store";
import { getProjectMonogram, isScratchProject } from "../utils/display";
import { ALL_KEYBINDINGS_REFERENCE } from "../vim/keyEngine";

interface ModalShellProps {
  readonly title: string;
  readonly icon: React.ReactNode;
  readonly onClose: () => void;
  readonly wide?: boolean;
  readonly helpKeys?: boolean;
  readonly initialFocus?: "input" | "panel";
  readonly onEscape?: () => boolean;
  readonly children: React.ReactNode;
}

interface ModalDialogProps extends Pick<ModalShellProps, "title" | "onClose" | "children"> {
  readonly className: string;
  readonly helpBody?: React.RefObject<HTMLDivElement | null>;
  readonly initialFocus?: "input" | "panel";
  readonly onEscape?: () => boolean;
}

const ModalDialog: React.FC<ModalDialogProps> = ({
  title,
  onClose,
  children,
  className,
  helpBody,
  initialFocus = "input",
  onEscape,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  // Capture focus before React commits any autoFocus inputs.
  const previousFocusRef = useRef(document.activeElement as HTMLElement | null);

  React.useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (panel && !panel.contains(document.activeElement)) {
        const field = panel.querySelector<HTMLElement>("input:not([disabled],[type=hidden]), textarea:not([disabled])");
        (helpBody || initialFocus === "panel" ? panel : field ?? panel).focus({ preventScroll: true });
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      const previous = previousFocusRef.current;
      if (previous?.isConnected && typeof previous.focus === "function") previous.focus({ preventScroll: true });
    };
  }, []);

  React.useLayoutEffect(() => {
    let pendingTop = false;
    const onKeyDown = (event: KeyboardEvent) => {
      const help = helpBody && !event.ctrlKey && !event.metaKey && !event.altKey;
      const { key } = event;
      if (event.isComposing) return;
      if (key === "Tab") {
        const panel = panelRef.current;
        if (!panel) return;
        const focusables = Array.from(
          panel.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.getClientRects().length > 0);
        if (focusables.length === 0) {
          event.preventDefault();
          panel.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || active === panel || !panel.contains(active)) {
            event.preventDefault();
            last.focus({ preventScroll: true });
          }
        } else {
          if (active === last || !panel.contains(active)) {
            event.preventDefault();
            first.focus({ preventScroll: true });
          }
        }
        return;
      }
      const top = pendingTop && key === "g";
      pendingTop = !!help && key === "g";
      if (helpBody && event.target instanceof HTMLInputElement) {
        if (key === "Enter" || key === "Escape" || (event.ctrlKey && key === "[")) {
          event.preventDefault();
          event.stopPropagation();
          panelRef.current?.focus({ preventScroll: true });
        }
        return;
      }
      if (help && key === "/") {
        event.preventDefault();
        const input = helpBody.current?.querySelector("input");
        input?.focus();
        input?.select();
      } else if (key === "Escape" || (event.ctrlKey && key === "[") || (help && (key === "q" || key === "?"))) {
        event.preventDefault();
        event.stopPropagation();
        if ((key === "Escape" || (event.ctrlKey && key === "[")) && onEscape?.()) return;
        onClose();
      } else if (helpBody?.current && (top || key === "G" || key === "Home" || key === "End" ||
          key === "PageDown" || key === "PageUp" || (event.ctrlKey && (key === "d" || key === "u")))) {
        event.preventDefault();
        event.stopPropagation();
        const el = helpBody.current;
        if (key === "G" || key === "End") el.scrollTop = el.scrollHeight;
        else if (top || key === "Home") el.scrollTop = 0;
        else el.scrollTop += el.clientHeight * (event.ctrlKey ? 0.5 : 0.9) * (key === "u" || key === "PageUp" ? -1 : 1);
      } else if (help && helpBody.current && ["j", "k", "ArrowDown", "ArrowUp"].includes(key)) {
        event.preventDefault();
        event.stopPropagation();
        helpBody.current.scrollTop += key === "j" || key === "ArrowDown" ? 64 : -64;
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [helpBody, onClose, onEscape]);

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

const ModalShell: React.FC<ModalShellProps> = ({
  title,
  icon,
  onClose,
  wide,
  helpKeys,
  initialFocus,
  onEscape,
  children,
}) => {
  const bodyRef = useRef<HTMLDivElement>(null);
  return (
    <ModalDialog
      title={title}
      onClose={onClose}
      helpBody={helpKeys ? bodyRef : undefined}
      initialFocus={initialFocus}
      onEscape={onEscape}
      className={`w-full ${wide ? "max-w-3xl" : "max-w-lg"} rounded-xl border border-[var(--border-focus)]/70 bg-[var(--bg-sidebar)] shadow-2xl overflow-hidden`}
    >
      <div className="px-4 py-2.5 border-b border-[var(--border)] bg-[var(--bg-elevated)] flex items-center gap-2">
        {icon}
        <h2 className="font-mono font-semibold text-xs text-[var(--text-primary)]">{title}</h2>
        <button
          type="button"
          aria-label="Close"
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

function ProjectBadge({ title }: { title: string }) {
  const mono = getProjectMonogram({ title });
  return (
    <span
      style={{ backgroundColor: mono.bg, color: mono.fg, borderColor: mono.border }}
      className="w-6 h-6 rounded-md border text-[10px] font-mono font-bold flex items-center justify-center shrink-0"
    >
      {mono.initials}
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

interface NewThreadProps extends DialogProps {
  readonly defaultWorktree: boolean;
  readonly projects: ReadonlyArray<ProjectShell>;
  readonly group?: ThreadGroup | null;
}

export const NewThreadModal: React.FC<NewThreadProps> = ({ open, ...props }) =>
  open ? <ProjectPicker {...props} /> : null;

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
  const showAddProject = !search || "add project".includes(search) || "new project".includes(search) || "folder".includes(search);
  type PickerRow = ProjectShell | null | "add-project";
  const rows: PickerRow[] = [
    ...(showScratch ? [null] : []),
    ...visible,
    ...(showAddProject ? ["add-project" as const] : []),
  ];
  const active = Math.min(cursor, rows.length - 1);
  const config=workspaceStore.getState().serverConfig;
  const useWorktree=(p:ProjectShell|null)=>override ?? ((config?.projectDefaults?.[p?.id ?? ""]?.defaultThreadEnvMode ?? p?.defaultThreadEnvMode ?? config?.defaults?.defaultThreadEnvMode)==="worktree");
  const activeRow = rows[active];
  const worktree=useWorktree(activeRow && activeRow !== "add-project" ? activeRow : null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active, query]);

  function launch(row: PickerRow) {
    if (row === "add-project") {
      workspaceStore.setActiveModal("add-project");
      return;
    }
    onClose();
    const project = row;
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
    const step = inputDirection(event);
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
          {rows.map((row, index) => {
            if (row === "add-project") {
              return (
                <button
                  key="add-project"
                  type="button"
                  ref={index === active ? activeRef : undefined}
                  onClick={() => launch("add-project")}
                  onFocus={() => setCursor(index)}
                  className={`mt-1 w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left border-t border-[var(--border)]/60 pt-2.5 cursor-pointer ${index === active ? "bg-[var(--bg-active)]" : "hover:bg-[var(--bg-hover)]"}`}
                >
                  <span className="w-6 h-6 rounded-md border border-dashed border-[var(--accent)]/50 bg-[var(--accent-soft)]/50 text-[var(--accent)] flex items-center justify-center shrink-0">
                    <FolderPlus size={13} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-medium text-[var(--text-primary)]">Add project</span>
                    <span className="block truncate text-[11.5px] text-[var(--text-muted)]">Browse a local folder or create a new project</span>
                  </span>
                  <KeyCaps keys="Space P" />
                </button>
              );
            }
            const project = row;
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
  const userSwitchedTabRef = useRef(false);

  const enabledProviders: ServerProviderInfo[] = useMemo(
    () =>
      (serverConfig?.providers ?? []).filter(
        (p) => p.enabled !== false && Array.isArray(p.models) && p.models.length > 0,
      ),
    [serverConfig?.providers],
  );

  const serverFavoriteSet = useMemo(
    () => new Set((serverConfig?.favoriteModels ?? []).map((f) => JSON.stringify([f.provider, f.model]))),
    [serverConfig?.favoriteModels],
  );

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

  const allEntries: ModelEntry[] = useMemo(() => {
    const entries: ModelEntry[] = [];
    const current = thread?.modelSelection;
    for (const p of enabledProviders) {
      for (const m of p.models) {
        const key = JSON.stringify([p.instanceId, m.id]);
        const same = current?.model === m.id && (current.instanceId ?? thread?.providerInstanceId) === p.instanceId;
        const options = same ? normalizeOptions(current?.options) : {};
        for (const opt of m.options ?? []) {
          const value = options[opt.id] ?? opt.currentValue ?? opt.default;
          if (value !== undefined) options[opt.id] = value;
        }
        Object.assign(options, draft[key]);
        const favorite = Object.prototype.hasOwnProperty.call(favoriteOverrides, key)
          ? Boolean(favoriteOverrides[key])
          : Boolean(m.favorite || serverFavoriteSet.has(key));
        entries.push({
          key,
          providerId: p.instanceId,
          driverKind: p.driverKind,
          providerName: p.displayName ?? p.instanceId,
          options: m.options,
          selection: { instanceId: p.instanceId, model: m.id, options },
          label: m.label ?? m.id,
          favorite,
        });
      }
    }
    return entries;
  }, [enabledProviders, thread?.modelSelection, thread?.providerInstanceId, draft, favoriteOverrides, serverFavoriteSet]);

  const favoriteEntries = useMemo(() => allEntries.filter((e) => e.favorite), [allEntries]);
  const railTabs = useMemo(
    () => ["favorites", ...enabledProviders.map((p) => p.instanceId)],
    [enabledProviders],
  );

  const pickInitialTabAndCursor = () => {
    const initialTab =
      favoriteEntries.length > 0
        ? "favorites"
        : enabledProviders.find(
            (p) => p.instanceId === (thread?.modelSelection?.instanceId ?? thread?.providerInstanceId),
          )?.instanceId ?? enabledProviders[0]?.instanceId ?? "favorites";
    const listForInitial =
      initialTab === "favorites"
        ? favoriteEntries
        : allEntries.filter((e) => e.providerId === initialTab);
    const currentIdx = listForInitial.findIndex(
      (e) =>
        thread?.modelSelection?.model === e.selection.model &&
        (thread.modelSelection.instanceId ?? thread.providerInstanceId) === e.providerId,
    );
    return { initialTab, initialCursor: currentIdx >= 0 ? currentIdx : 0 };
  };

  useEffect(() => {
    if (!open) return;
    userSwitchedTabRef.current = false;
    setQuery("");
    setDraft({});
    setFocusPane("models");
    setOptionCursor(0);
    setRuntimeMenuOpen(false);
    const { initialTab, initialCursor } = pickInitialTabAndCursor();
    setActiveTab(initialTab);
    setCursor(initialCursor);
    const timer = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, [open, thread?.id]);

  useEffect(() => {
    if (!open || !serverConfig || userSwitchedTabRef.current) return;
    const { initialTab, initialCursor } = pickInitialTabAndCursor();
    setActiveTab(initialTab);
    setCursor(initialCursor);
  }, [open, serverConfig]);

  const trimmed = query.trim().toLowerCase();
  const visibleEntries = useMemo(
    () =>
      trimmed
        ? allEntries.filter((e) =>
            `${e.providerName} ${e.label} ${e.selection.model}`.toLowerCase().includes(trimmed),
          )
        : activeTab === "favorites"
          ? favoriteEntries
          : allEntries.filter((e) => e.providerId === activeTab),
    [trimmed, allEntries, activeTab, favoriteEntries],
  );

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
    userSwitchedTabRef.current = true;
    const idx = railTabs.indexOf(activeTab);
    const next = railTabs[(((idx + direction) % railTabs.length) + railTabs.length) % railTabs.length]!;
    setQuery("");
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
      onEscape={() => {
        if (runtimeMenuOpen) {
          setRuntimeMenuOpen(false);
          return true;
        }
        return false;
      }}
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
              userSwitchedTabRef.current = true;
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
                  userSwitchedTabRef.current = true;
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
                  const step = inputDirection(e);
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
              inputDirection(e) || (plain && e.key === "j" ? 1 : plain && e.key === "k" ? -1 : 0);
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
    if (!open) {
      setBusy(false);
      return;
    }
    const fresh = loadSavedRemoteConfig();
    setUrl(fresh.httpBaseUrl);
    setToken(fresh.token);
    setBusy(false);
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
              disabled={busy}
              onClick={async () => {
                if (busy) return;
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
              className="px-2.5 py-1 rounded bg-[var(--green)] text-[#0b0e14] font-semibold disabled:opacity-50 cursor-pointer"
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
              disabled={busy}
              onClick={async () => {
                if (busy) return;
                setBusy(true);
                try {
                  await workspaceStore.connectDemo();
                  onClose();
                } finally {
                  setBusy(false);
                }
              }}
              className="px-3 py-1.5 rounded border border-[var(--border)] text-[var(--amber)] hover:bg-[var(--bg-hover)] disabled:opacity-50 cursor-pointer"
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

const RenameThreadForm: React.FC<{
  readonly thread: ThreadShell;
  readonly onClose: () => void;
}> = ({ thread, onClose }) => {
  const [title, setTitle] = useState(thread.title);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
    return () => clearTimeout(timer);
  }, []);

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

export const RenameThreadModal: React.FC<{
  readonly open: boolean;
  readonly thread: ThreadShell | null;
  readonly onClose: () => void;
}> = ({ open, thread, onClose }) => {
  if (!open || !thread) return null;
  return <RenameThreadForm key={thread.id} thread={thread} onClose={onClose} />;
};

export const HelpModal: React.FC<{ readonly open: boolean; readonly onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const [query, setQuery] = useState("");
  if (!open) return null;
  const words = query.trim().toLowerCase().split(/\s+/);
  const sections = ALL_KEYBINDINGS_REFERENCE.map(({ category, bindings }) => ({
    category,
    bindings: bindings.filter(({ key, label }) => {
      const text = (category + key + " " + category + " " + key + " " + label).toLowerCase();
      return words.every(word => text.includes(word));
    }),
  })).filter(section => section.bindings.length);


  return (
    <ModalShell
      title="vi3code — Vim Keybindings & Commands"
      icon={<Keyboard className="w-4 h-4 text-[var(--accent)]" />}
      onClose={onClose}
      wide
      helpKeys
    >
      <div className="sticky -top-4 z-10 -mt-4 py-3 mb-2 flex items-center gap-3 bg-[var(--bg-sidebar)]">
        <input
          aria-label="Filter shortcuts"
          placeholder="/  Filter shortcuts by key or action"
          className="flex-1 min-w-0 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-xs outline-none focus:border-[var(--border-focus)]"
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            e.currentTarget.parentElement?.parentElement?.scrollTo(0, 0);
          }}
        />
        <span className="hidden sm:inline text-xs text-[var(--text-muted)]">j/k scroll · gg/G jump · q close</span>
      </div>
      {!sections.length && <p className="py-6 text-center text-sm text-[var(--text-muted)]">No matching shortcuts</p>}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
        {sections.map((section) => (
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
                  <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-status)] border border-[var(--border)] text-[var(--amber)] text-[10.5px]">
                    {["g", "z", "[", "]", "Ctrl+w", "Space"].includes(section.category) ? section.category + " " : ""}{b.key}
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

function isRootDir(p: string): boolean {
  const trimmed = p.trim();
  return !trimmed || trimmed === "/" || /^[a-zA-Z]:[\\/]?$/.test(trimmed);
}

function getParentDir(p: string): string | null {
  const trimmed = p.trim();
  if (isRootDir(trimmed)) return null;
  const isWin = /^[a-zA-Z]:[\\/]/.test(trimmed);
  const normalized = trimmed.replace(/[\\/]+$/, "");
  if (isWin) {
    const idx = Math.max(normalized.lastIndexOf("\\"), normalized.lastIndexOf("/"));
    if (idx <= 2) return `${normalized.slice(0, 2)}\\`;
    return normalized.slice(0, idx);
  }
  const idx = normalized.lastIndexOf("/");
  return idx <= 0 ? "/" : normalized.slice(0, idx);
}

function asBrowseDir(p: string): string {
  const trimmed = p.trim();
  if (!trimmed) return "/";
  return /[\\/]$/.test(trimmed) ? trimmed : `${trimmed}/`;
}

function cleanProjectPath(p: string): string {
  const trimmed = p.trim();
  if (!trimmed || trimmed === "/" || /^[a-zA-Z]:[\\/]?$/.test(trimmed)) return trimmed || "/";
  return trimmed.replace(/[\\/]+$/, "");
}

export const AddProjectModal: React.FC<DialogProps> = ({ open, onClose }) => {
  const [mode, setMode] = useState<"local" | "new">("local");
  const [path, setPath] = useState("");
  const [parentPath, setParentPath] = useState("");
  const [entries, setEntries] = useState<ReadonlyArray<FilesystemBrowseEntry>>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const [name, setName] = useState("");
  const pathInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const reqSeqRef = useRef(0);
  const openSessionRef = useRef(0);
  const skipNextDebounceRef = useRef(false);

  const runBrowse = React.useCallback(async (target: string, syncInput: boolean): Promise<"ok" | "error" | "stale"> => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setBrowseError(null);
    try {
      const res = await workspaceStore.browseFilesystem(target);
      if (seq !== reqSeqRef.current) return "stale";
      if (!res) {
        setEntries([]);
        setBrowseError("Directory browsing is unavailable — type or paste a path above.");
        return "error";
      }
      setParentPath(res.parentPath);
      setEntries(res.entries);
      const hasUp = Boolean(res.parentPath && getParentDir(res.parentPath));
      setCursor(res.entries.length > 0 ? (hasUp ? 1 : 0) : -1);
      if (syncInput && res.parentPath) {
        skipNextDebounceRef.current = true;
        setPath(asBrowseDir(res.parentPath));
      }
      return "ok";
    } catch (err) {
      if (seq !== reqSeqRef.current) return "stale";
      setEntries([]);
      setBrowseError(err instanceof Error ? err.message : "Unable to read directory");
      return "error";
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    openSessionRef.current += 1;
    if (!open) {
      reqSeqRef.current++;
      return;
    }
    setMode("local");
    setName("");
    setEntries([]);
    setParentPath("");
    setBrowseError(null);
    setSubmitError(null);
    setSubmitting(false);
    setCursor(0);
    skipNextDebounceRef.current = true;
    setPath("");

    let active = true;
    void (async () => {
      const initialResult = await runBrowse("~/", true);
      if (!active) return;
      if (initialResult === "error") {
        const rootResult = await runBrowse("/", true);
        if (active && rootResult === "error") {
          skipNextDebounceRef.current = true;
          setPath("/");
          setParentPath("/");
        }
      }
      requestAnimationFrame(() => pathInputRef.current?.focus({ preventScroll: true }));
    })();

    return () => {
      active = false;
      openSessionRef.current += 1;
    };
  }, [open, runBrowse]);

  useEffect(() => {
    if (!open || mode !== "local") return;
    if (skipNextDebounceRef.current) {
      skipNextDebounceRef.current = false;
      return;
    }
    const target = path.trim() || "/";
    const timer = setTimeout(() => {
      void runBrowse(target, false);
    }, 100);
    return () => clearTimeout(timer);
  }, [open, mode, path, runBrowse]);

  const upDir = parentPath ? getParentDir(parentPath) : null;
  type BrowseRow =
    | { readonly kind: "up"; readonly fullPath: string }
    | { readonly kind: "dir"; readonly entry: FilesystemBrowseEntry };
  const rows: BrowseRow[] = [
    ...(upDir ? [{ kind: "up" as const, fullPath: upDir }] : []),
    ...entries.map((entry) => ({ kind: "dir" as const, entry })),
  ];
  const clampedCursor = cursor < 0 ? -1 : Math.min(cursor, Math.max(0, rows.length - 1));

  useEffect(() => {
    if (!open || mode !== "local" || !listRef.current || clampedCursor < 0) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-dir-idx="${clampedCursor}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [open, mode, clampedCursor, rows.length]);

  if (!open) return null;

  const isLocal = mode === "local";
  const canAdd = !submitting && (isLocal ? Boolean(path.trim()) : Boolean(name.trim()));

  const submitAdd = async () => {
    if (submitting) return;
    setSubmitError(null);
    const session = openSessionRef.current;
    const isCurrent = () => session === openSessionRef.current;
    const targetThreadId = workspaceStore.getState().modalTargetThreadId;
    if (isLocal) {
      const cleaned = cleanProjectPath(path);
      if (!cleaned) return;
      setSubmitting(true);
      try {
        const res = await workspaceStore.addProject(cleaned, name.trim() || undefined);
        if (!isCurrent()) return;
        if (!res.ok) {
          setSubmitError(res.error ?? "Failed to add project");
          return;
        }
        if (targetThreadId) {
          const moveRes = await workspaceStore.moveThreadWorkspace(
            targetThreadId,
            res.projectId ? { type: "project", projectId: res.projectId } : { type: "project-directory", path: cleaned },
          );
          if (!isCurrent()) return;
          if (!moveRes.ok) {
            setSubmitError(moveRes.error ?? "Failed to move thread to project");
            return;
          }
        }
        onClose();
      } finally {
        if (isCurrent()) setSubmitting(false);
      }
    } else {
      const trimmedName = name.trim();
      if (!trimmedName) return;
      setSubmitting(true);
      try {
        const res = await workspaceStore.createNewProject(trimmedName);
        if (!isCurrent()) return;
        if (!res.ok) {
          setSubmitError(res.error ?? "Failed to create project");
          return;
        }
        if (targetThreadId && res.projectId) {
          const moveRes = await workspaceStore.moveThreadWorkspace(targetThreadId, { type: "project", projectId: res.projectId });
          if (!isCurrent()) return;
          if (!moveRes.ok) {
            setSubmitError(moveRes.error ?? "Failed to move thread to project");
            return;
          }
        }
        onClose();
      } finally {
        if (isCurrent()) setSubmitting(false);
      }
    }
  };

  const navigateTo = (target: string) => {
    const dirTarget = asBrowseDir(target);
    skipNextDebounceRef.current = true;
    setPath(dirTarget);
    setSubmitError(null);
    void runBrowse(dirTarget, true);
    pathInputRef.current?.focus({ preventScroll: true });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      void submitAdd();
      return;
    }
    if (!isLocal) return;
    if (e.target === nameInputRef.current) {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        void submitAdd();
      }
      return;
    }

    const step = inputDirection(e);
    if (step && rows.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      if (clampedCursor < 0) {
        setCursor(step > 0 ? 0 : rows.length - 1);
      } else {
        setCursor((clampedCursor + step + rows.length) % rows.length);
      }
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      if (clampedCursor >= 0 && rows[clampedCursor]) {
        const row = rows[clampedCursor]!;
        navigateTo(row.kind === "up" ? row.fullPath : row.entry.fullPath);
      } else {
        void submitAdd();
      }
      return;
    }
    if (e.key === "Backspace" && upDir) {
      const target = e.target;
      if (
        !(target instanceof HTMLInputElement) ||
        (target.selectionStart === 0 && target.selectionEnd === 0)
      ) {
        e.preventDefault();
        e.stopPropagation();
        navigateTo(upDir);
      }
    }
  };

  return (
    <ModalDialog
      title="Add project"
      onClose={onClose}
      className="w-full max-w-[560px] rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl overflow-hidden flex flex-col"
    >
      <div onKeyDown={handleKeyDown} className="flex flex-col min-h-0">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[var(--border)] flex items-center gap-2.5 shrink-0">
          <FolderPlus size={16} className="text-[var(--accent)] shrink-0" />
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Add project</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="ml-auto p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Mode Toggle */}
        <div className="px-4 pt-3 pb-2 shrink-0">
          <div className="inline-flex p-0.5 rounded-xl bg-[var(--bg-app)]/70 border border-[var(--border)]">
            {([
              ["local", "Local folder"],
              ["new", "New project"],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => {
                  setMode(value);
                  requestAnimationFrame(() =>
                    (value === "local" ? pathInputRef.current : nameInputRef.current)?.focus({
                      preventScroll: true,
                    }),
                  );
                }}
                className={`px-3 py-1.5 rounded-lg text-[12.5px] font-medium transition-colors cursor-pointer ${
                  mode === value
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-sm"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {isLocal ? (
          <div className="px-4 pb-3 space-y-2.5 min-h-0 flex-1 flex flex-col">
            {/* Path Input Bar + Add Button */}
            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-0 flex items-center gap-2 px-3 h-9 rounded-xl border border-[var(--border)] bg-[var(--bg-app)]/60 focus-within:border-[var(--border-focus)]/80">
                <Folder size={14} className="text-[var(--text-muted)] shrink-0" />
                <input
                  ref={pathInputRef}
                  autoFocus
                  type="text"
                  aria-label="Folder path"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  placeholder="/path/to/project"
                  spellCheck={false}
                  className="flex-1 min-w-0 bg-transparent font-mono text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                />
                {loading && <LoaderCircle size={13} className="text-[var(--accent)] animate-spin shrink-0" />}
              </div>
              <button
                type="button"
                disabled={!canAdd}
                onClick={() => void submitAdd()}
                className="h-9 px-3 rounded-xl bg-[var(--accent)] text-[#0b0e14] font-semibold text-[12.5px] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-40 cursor-pointer hover:brightness-110 transition-all"
              >
                <span>{submitting ? "Adding…" : "Add"}</span>
                <kbd className="px-1 py-0.5 rounded bg-black/20 font-mono text-[10px] leading-none">
                  {clampedCursor < 0 ? "Enter" : "Ctrl+↵"}
                </kbd>
              </button>
            </div>
            {submitError && (
              <div className="px-2.5 py-2 rounded-lg border border-[var(--red)]/35 bg-[var(--red-soft)] text-[12px] text-[var(--red)] flex items-start gap-2">
                <AlertCircle size={14} className="shrink-0 mt-0.5" />
                <span className="min-w-0 break-words">{submitError}</span>
              </div>
            )}

            {/* Directories List */}
            <div className="space-y-1">
              <div className="px-1 flex items-center justify-between text-[11px] font-medium text-[var(--text-muted)]">
                <span>Directories</span>
                {parentPath && (
                  <span className="font-mono text-[10.5px] truncate max-w-[340px]" title={parentPath}>
                    {parentPath}
                  </span>
                )}
              </div>
              <div
                ref={listRef}
                role="listbox"
                aria-label="Directories"
                className="h-[260px] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--bg-app)]/45 p-1 space-y-0.5"
              >
                {browseError && (
                  <div className="mx-1 mt-1 px-2.5 py-2 rounded-lg border border-[var(--red)]/35 bg-[var(--red-soft)] text-[12px] text-[var(--red)] flex items-start gap-2">
                    <AlertCircle size={14} className="shrink-0 mt-0.5" />
                    <span className="min-w-0 break-words">
                      Unable to read directory: {browseError}
                    </span>
                  </div>
                )}

                {rows.map((row, idx) => {
                  const isActive = idx === clampedCursor;
                  if (row.kind === "up") {
                    return (
                      <button
                        key="..up"
                        data-dir-idx={idx}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        onMouseMove={() => setCursor(idx)}
                        onClick={() => navigateTo(row.fullPath)}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left text-[13px] transition-colors cursor-pointer ${
                          isActive
                            ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <CornerLeftUp size={14} className="text-[var(--text-muted)] shrink-0" />
                        <span className="font-mono">..</span>
                      </button>
                    );
                  }
                  return (
                    <button
                      key={row.entry.fullPath}
                      data-dir-idx={idx}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onMouseMove={() => setCursor(idx)}
                      onClick={() => navigateTo(row.entry.fullPath)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left text-[13px] transition-colors cursor-pointer ${
                        isActive
                          ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <Folder size={14} className="text-[var(--accent)]/85 shrink-0" />
                      <span className="truncate font-mono text-[12.5px]">{row.entry.name}</span>
                    </button>
                  );
                })}

                {!loading && !browseError && entries.length === 0 && (
                  <div className="px-3 py-8 text-center text-[12.5px] text-[var(--text-muted)]">
                    No subdirectories
                  </div>
                )}

                {loading && rows.length === 0 && (
                  <div className="px-3 py-8 flex items-center justify-center gap-2 text-[12.5px] text-[var(--text-muted)]">
                    <LoaderCircle size={14} className="animate-spin text-[var(--accent)]" />
                    <span>Reading directories…</span>
                  </div>
                )}
              </div>
            </div>

            {/* Optional Name Row */}
            <input
              ref={nameInputRef}
              type="text"
              aria-label="Optional project name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Optional project name (defaults to folder name)"
              className="w-full h-9 px-3 rounded-xl border border-[var(--border)] bg-[var(--bg-app)]/45 text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-focus)]/80"
            />
          </div>
        ) : (
          <form
            className="px-4 pb-4 pt-2 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void submitAdd();
            }}
          >
            {submitError && (
              <div className="px-2.5 py-2 rounded-lg border border-[var(--red)]/35 bg-[var(--red-soft)] text-[12px] text-[var(--red)] flex items-start gap-2">
                <AlertCircle size={14} className="shrink-0 mt-0.5" />
                <span className="min-w-0 break-words">{submitError}</span>
              </div>
            )}
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium text-[var(--text-secondary)]">
                Project name
              </label>
              <input
                ref={nameInputRef}
                autoFocus
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="my-new-project"
                className="w-full h-10 px-3 rounded-xl border border-[var(--border)] bg-[var(--bg-app)]/60 text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-focus)]/80"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={!canAdd}
                className="h-9 px-4 rounded-xl bg-[var(--accent)] text-[#0b0e14] font-semibold text-[12.5px] disabled:opacity-40 cursor-pointer hover:brightness-110 transition-all"
              >
                Create project
              </button>
            </div>
          </form>
        )}

        {/* Footer Bar */}
        <div className="px-4 py-2.5 border-t border-[var(--border)] bg-[var(--bg-sidebar)]/60 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] shrink-0">
          {isLocal ? (
            <span className="truncate">
              ↑↓ Navigate · Enter Open · Backspace Up · Ctrl+↵ Add · Esc Close
            </span>
          ) : (
            <span className="truncate">Enter Create · Esc Close</span>
          )}
          {isLocal && window.desktopBridge?.pickFolder && (
            <button
              type="button"
              onClick={async () => {
                try {
                  const picked = await window.desktopBridge?.pickFolder?.({
                    initialPath: path.trim() || undefined,
                  });
                  if (picked) {
                    navigateTo(picked);
                  }
                } catch (err) {
                  workspaceStore.pushToast(String(err), "error");
                }
              }}
              className="shrink-0 px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            >
              Browse…
            </button>
          )}
        </div>
      </div>
    </ModalDialog>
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
  const [loading, setLoading] = useState(false);
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let alive = true;
    setCursor(0);
    if (split && !query.trim()) {
      setRows([]);
      setLoading(false);
      setStatus("");
      return;
    }
    setLoading(true);
    setStatus("");
    const timer = setTimeout(() => {
      Promise.resolve()
        .then(() => load(query.trim()))
        .then((items) => {
          if (alive) {
            const list = Array.isArray(items) ? items : [];
            setRows(list);
            setLoading(false);
            setStatus(list.length ? "" : "No matches");
          }
        })
        .catch((err) => {
          if (alive) {
            setLoading(false);
            setStatus(err instanceof Error ? err.message : String(err));
          }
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
          if (e.nativeEvent.isComposing) return;
          const delta = inputDirection(e);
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
      {(loading || status) && (
        <p role="status" className={loading ? "text-[var(--text-muted)]" : undefined}>
          {loading ? "Searching…" : status}
        </p>
      )}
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
  const safeClose = () => {
    if (!busy) onClose();
  };
  async function run(action: () => Promise<void>, successMessage: string) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      workspaceStore.pushToast(successMessage, "success");
      if (workspaceStore.getState().activeModal === "git-branch") onClose();
    } catch (err) {
      workspaceStore.pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <ModalShell title="Git branches" icon={<GitBranch size={15} />} onClose={safeClose}>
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
        choose={(b) =>
          b.current ? safeClose() : void run(() => backend.switchBranch(cwd, b.name), `Switched to ${b.name}`)
        }
        controls={(q) => (
          <div className="flex gap-2">
            <button
              className={pill}
              disabled={busy || !q}
              onClick={() => void run(() => backend.createBranch(cwd, q), `Created branch ${q}`)}
            >
              Create &amp; Switch Branch
            </button>
            <button
              className={pill}
              disabled={busy}
              onClick={() => void run(() => backend.gitPull(cwd), "Pulled latest changes")}
            >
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

export const ConfirmDeleteThreadModal: React.FC<{
  readonly open: boolean;
  readonly thread: ThreadShell | null;
  readonly project: ProjectShell | null;
  readonly onClose: () => void;
}> = ({ open, thread, project, onClose }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open || !thread) return;
    setBusy(false);
    setError(null);
    const frame = requestAnimationFrame(() => {
      cancelRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, thread?.id]);

  if (!open || !thread) return null;

  const projectLabel = isScratchProject(project) ? "No project" : project!.title;
  const subtitle = thread.branch ? `${projectLabel} · ${thread.branch}` : projectLabel;

  const handleDelete = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await workspaceStore.deleteThread(thread.id);
      if (res.ok) {
        onClose();
      } else {
        setError(res.error || "Failed to delete thread.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog
      title="Delete thread?"
      onClose={onClose}
      initialFocus="panel"
      className="w-full max-w-[460px] rounded-2xl border border-[var(--red)]/40 bg-[var(--bg-panel)] shadow-2xl overflow-hidden flex flex-col"
    >
      <div className="px-5 pt-4 pb-3 flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-[var(--red-soft)] border border-[var(--red)]/30 flex items-center justify-center shrink-0">
          <Trash2 className="w-4 h-4 text-[var(--red)]" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">Delete thread?</h2>
          <p className="mt-1 text-[13px] font-medium text-[var(--text-primary)] break-words">
            “{thread.title}”
          </p>
          <p className="mt-0.5 text-[11.5px] font-mono text-[var(--text-muted)] truncate">
            {subtitle}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-5 pb-4 space-y-3">
        <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          This permanently deletes the thread and its conversation history. This cannot be undone.
        </p>

        {error && (
          <div className="px-3 py-2 rounded-xl border border-[var(--red)]/40 bg-[var(--red-soft)] text-[12px] text-[var(--red)] flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="min-w-0 break-words">{error}</span>
          </div>
        )}
      </div>

      <div className="px-5 py-3 border-t border-[var(--border)] bg-[var(--bg-sidebar)]/60 flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            void workspaceStore.updateThread(thread.id, { type: "archive", archived: true });
            onClose();
          }}
          className="text-[12px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
        >
          Archive instead
        </button>
        <div className="flex items-center gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--border-focus)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDelete()}
            className="h-8 px-3 rounded-lg bg-[var(--red)] text-[var(--bg-status)] text-[12.5px] font-semibold hover:brightness-110 disabled:opacity-50 cursor-pointer transition-all"
          >
            {busy ? "Deleting…" : error ? "Retry delete" : "Delete permanently"}
          </button>
        </div>
      </div>
    </ModalDialog>
  );
};

export const MoveWorkspaceModal: React.FC<{
  readonly open: boolean;
  readonly thread: ThreadShell | null;
  readonly projects: ReadonlyArray<ProjectShell>;
  readonly onClose: () => void;
}> = ({ open, thread, projects, onClose }) => {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [customOpen, setCustomOpen] = useState(false);
  const [customPath, setCustomPath] = useState("");
  const [focusArea, setFocusArea] = useState<"search" | "custom">("search");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const customInputRef = useRef<HTMLInputElement | null>(null);
  const openSessionRef = useRef(0);

  const nonScratchProjects = projects.filter((p) => !isScratchProject(p));
  const isThreadScratch = thread
    ? nonScratchProjects.every((p) => p.id !== thread.projectId)
    : false;

  const trimmed = query.trim().toLowerCase();
  type RowOption =
    | {
        readonly kind: "project";
        readonly project: ProjectShell;
        readonly target: ThreadWorkspaceDestination;
        readonly isCurrent: boolean;
      }
    | {
        readonly kind: "scratch";
        readonly target: ThreadWorkspaceDestination;
        readonly isCurrent: boolean;
      };

  const options: RowOption[] = [
    ...nonScratchProjects
      .filter((p) => !trimmed || `${p.title} ${p.workspaceRoot}`.toLowerCase().includes(trimmed))
      .map((project) => ({
        kind: "project" as const,
        project,
        target: { type: "project", projectId: project.id } as const,
        isCurrent: thread ? project.id === thread.projectId : false,
      })),
    ...(!trimmed || "no project scratch".includes(trimmed)
      ? [
          {
            kind: "scratch" as const,
            target: { type: "scratch" } as const,
            isCurrent: isThreadScratch,
          },
        ]
      : []),
  ];

  useEffect(() => {
    openSessionRef.current += 1;
    if (!open || !thread) return;
    setQuery("");
    setCustomOpen(false);
    setCustomPath("");
    setFocusArea("search");
    setBusy(false);
    setError(null);
    const firstValidProjectIdx = nonScratchProjects.findIndex((p) => p.id !== thread.projectId);
    const firstValid =
      firstValidProjectIdx >= 0
        ? firstValidProjectIdx
        : isThreadScratch
          ? 0
          : nonScratchProjects.length;
    setCursor(firstValid);
    const frame = requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(frame);
      openSessionRef.current += 1;
    };
  }, [open, thread?.id]);

  const clampedCursor = Math.min(cursor, Math.max(0, options.length - 1));
  useEffect(() => {
    if (!open || focusArea !== "search") return;
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [open, focusArea, clampedCursor, options.length]);

  if (!open || !thread) return null;

  const move = async (target: ThreadWorkspaceDestination) => {
    if (busy) return;
    const session = openSessionRef.current;
    const isCurrent = () => session === openSessionRef.current;
    setBusy(true);
    setError(null);
    try {
      const res = await workspaceStore.moveThreadWorkspace(thread.id, target);
      if (!isCurrent()) return;
      if (res.ok) {
        onClose();
      } else {
        setError(res.error || "Failed to move thread workspace.");
      }
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };

  const handleEscape = () => {
    if (focusArea === "custom") {
      if (customPath.trim()) {
        setCustomPath("");
      } else {
        setCustomOpen(false);
      }
      setFocusArea("search");
      searchRef.current?.focus({ preventScroll: true });
      return true;
    }
    return false;
  };

  return (
    <ModalDialog
      title="Move to project"
      onClose={onClose}
      onEscape={handleEscape}
      className="w-full max-w-[520px] rounded-2xl border border-[var(--border)] bg-[var(--bg-panel)] shadow-2xl overflow-hidden flex flex-col"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-[var(--border)] flex items-center gap-2.5 shrink-0">
        <FolderGit2 size={16} className="text-[var(--accent)] shrink-0" />
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)] leading-tight">
            Move to project
          </h2>
          <p className="text-[11.5px] text-[var(--text-muted)] truncate">{thread.title}</p>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Searchable Filter Input */}
      <div className="px-3.5 py-2.5 border-b border-[var(--border)] shrink-0">
        <div className="flex items-center gap-2 px-2.5 h-8 rounded-lg border border-[var(--border)] bg-[var(--bg-app)]/55 focus-within:border-[var(--border-focus)]/80">
          <Search size={14} className="text-[var(--text-muted)] shrink-0" />
          <input
            ref={searchRef}
            autoFocus
            type="text"
            aria-label="Filter projects"
            value={query}
            onFocus={() => setFocusArea("search")}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
              setFocusArea("search");
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              const step = inputDirection(e);
              if (step && options.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                setCursor((clampedCursor + step + options.length) % options.length);
              } else if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                const picked = options[clampedCursor];
                if (picked && !picked.isCurrent) void move(picked.target);
              }
            }}
            placeholder="Filter projects…"
            className="flex-1 min-w-0 bg-transparent text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="mx-3.5 mt-2.5 px-3 py-2 rounded-xl border border-[var(--red)]/40 bg-[var(--red-soft)] text-[12px] text-[var(--red)] flex items-start gap-2 shrink-0">
          <AlertCircle size={14} className="shrink-0 mt-0.5" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {/* Project List */}
      <div className="px-2 py-2 max-h-72 overflow-y-auto space-y-0.5">
        {options.map((opt, idx) => {
          const isHighlighted = focusArea === "search" && idx === clampedCursor;
          return (
            <button
              key={opt.kind === "project" ? opt.project.id : "scratch"}
              type="button"
              ref={isHighlighted ? activeRef : undefined}
              disabled={busy || opt.isCurrent}
              onMouseMove={() => {
                if (focusArea === "search") setCursor(idx);
              }}
              onClick={() => {
                if (!opt.isCurrent) void move(opt.target);
              }}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                opt.isCurrent
                  ? "opacity-55 cursor-default"
                  : busy
                    ? "opacity-50 cursor-wait"
                    : "cursor-pointer"
              } ${
                isHighlighted
                  ? opt.isCurrent
                    ? "bg-[var(--bg-elevated)]/70"
                    : "bg-[var(--bg-active)]"
                  : opt.isCurrent
                    ? ""
                    : "hover:bg-[var(--bg-hover)]"
              }`}
            >
              {opt.kind === "project" ? (
                <ProjectBadge title={opt.project.title.trim()} />
              ) : (
                <span className="w-6 h-6 rounded-md border border-dashed border-[var(--text-muted)]/60 shrink-0" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-[var(--text-primary)]">
                  {opt.kind === "project" ? opt.project.title : "No project (Scratch)"}
                </span>
                {opt.kind === "project" && (
                  <span className="block truncate text-[11px] font-mono text-[var(--text-muted)]">
                    {opt.project.workspaceRoot}
                  </span>
                )}
              </span>
              {opt.isCurrent && (
                <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                  Current
                </span>
              )}
            </button>
          );
        })}
        {options.length === 0 && (
          <p className="px-3 py-6 text-center text-[12.5px] text-[var(--text-muted)]">
            No matching projects
          </p>
        )}
      </div>

      {/* Collapsible Custom Directory Row */}
      <div className="px-3 py-2 border-t border-[var(--border)] bg-[var(--bg-app)]/30 shrink-0">
        <button
          type="button"
          aria-expanded={customOpen}
          onClick={() => {
            const next = !customOpen;
            setCustomOpen(next);
            if (next) {
              setFocusArea("custom");
              requestAnimationFrame(() => customInputRef.current?.focus({ preventScroll: true }));
            } else {
              setFocusArea("search");
              searchRef.current?.focus({ preventScroll: true });
            }
          }}
          className="w-full flex items-center gap-1.5 px-1 py-1 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          {customOpen ? (
            <ChevronDown size={13} className="shrink-0" />
          ) : (
            <ChevronRight size={13} className="shrink-0" />
          )}
          <span>Move to custom directory…</span>
        </button>

        {customOpen && (
          <form
            className="mt-2 flex items-center gap-2"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setFocusArea("search");
              }
            }}
            onSubmit={(e) => {
              e.preventDefault();
              const clean = customPath.trim();
              if (clean) void move({ type: "directory", path: clean });
            }}
          >
            <input
              ref={customInputRef}
              type="text"
              aria-label="Custom directory path"
              value={customPath}
              onFocus={() => setFocusArea("custom")}
              onChange={(e) => setCustomPath(e.target.value)}
              placeholder="/path/to/directory"
              spellCheck={false}
              className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-app)]/70 font-mono text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-focus)]/80"
            />
            <button
              type="submit"
              disabled={busy || !customPath.trim()}
              className="h-8 px-3 rounded-lg bg-[var(--accent)] text-[#0b0e14] text-[12px] font-semibold shrink-0 disabled:opacity-40 cursor-pointer hover:brightness-110 transition-all"
            >
              Move
            </button>
          </form>
        )}
      </div>

      {/* Footer */}
      <div className="px-3.5 py-2.5 border-t border-[var(--border)] bg-[var(--bg-sidebar)]/60 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            const session = openSessionRef.current;
            const isCurrent = () => session === openSessionRef.current;
            setBusy(true);
            try {
              await workspaceStore.createProjectFromThread(thread.id);
              if (isCurrent()) onClose();
            } finally {
              if (isCurrent()) setBusy(false);
            }
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer transition-colors"
        >
          <FolderPlus size={13} />
          <span>Create new project from this thread</span>
        </button>
        <span className="text-[11px] text-[var(--text-muted)] shrink-0">↑↓ · Enter · Esc</span>
      </div>
    </ModalDialog>
  );
};
