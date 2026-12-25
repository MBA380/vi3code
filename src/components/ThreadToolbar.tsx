import React from "react";
import {
  CheckCircle2,
  Columns2,
  Ellipsis,
  FastForward,
  FileDiff,
  Folder,
  FolderInput,
  FolderPlus,
  GitBranch,
  GitFork,
  Globe,
  PanelLeft,
  PanelRight,
  Pin,
  Search,
  Terminal,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { ProjectShell, ThreadShell } from "../protocol/types";
import { getSettleAndAdvanceHandler } from "../state/settleAndAdvance";
import { workspaceStore } from "../state/store";
import { getProjectMonogram, isScratchProject } from "../utils/display";
import type { InspectorTab } from "../vim/types";

interface Action {
  label: string;
  icon: LucideIcon;
  run: () => void;
  shortcut?: string;
  pressed?: boolean;
  danger?: boolean;
  separatorBefore?: boolean;
}

const iconButton =
  "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-strong)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent)]";

export function SidebarToggle() {
  return (
    <button
      className={iconButton}
      title="Toggle sidebar (Space e)"
      onClick={() => workspaceStore.toggleSidebar()}
    >
      <PanelLeft size={16} />
    </button>
  );
}

function MoreActions({ actions }: { actions: Action[] }) {
  const [open, setOpen] = React.useState(false);
  const menu = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div
      ref={menu}
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (!open) return;
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
        if (["ArrowUp", "ArrowDown", "j", "k"].includes(e.key)) {
          e.preventDefault();
          const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=menuitem]"));
          const step = e.key === "ArrowUp" || e.key === "k" ? -1 : 1;
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          buttons[(index + step + buttons.length) % buttons.length]?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        className={iconButton}
        title="More thread actions"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis size={18} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Thread actions"
          className="absolute z-30 right-0 top-full mt-1 p-1 w-56 max-w-[80vw] overflow-y-auto max-h-[60vh] rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] shadow-xl"
        >
          {actions.map(({ icon: Icon, label, run, shortcut, danger, separatorBefore }, i) => (
            <React.Fragment key={label}>
              {separatorBefore && <div role="separator" className="my-1 border-t border-[var(--border)]" />}
              <button
                role="menuitem"
                autoFocus={i === 0}
                className={`flex items-center w-full gap-2.5 p-2 rounded-lg text-[13px] transition-colors ${
                  danger
                    ? "text-[var(--red)] hover:bg-[var(--red-soft)] focus:bg-[var(--red-soft)]"
                    : "hover:bg-[var(--bg-hover)] focus:bg-[var(--bg-active)]"
                }`}
                onClick={() => {
                  setOpen(false);
                  run();
                  requestAnimationFrame(() => {
                    if (!document.activeElement || document.activeElement === document.body) {
                      trigger.current?.focus();
                    }
                  });
                }}
              >
                <Icon size={15} className="shrink-0" />
                <span className="truncate">{label}</span>
                {shortcut && <kbd className="ml-auto text-[11px] text-[var(--text-muted)]">{shortcut}</kbd>}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

export function ThreadToolbar({
  thread,
  project = null,
  width,
  primary,
  split,
  contextOpen,
  onToggleContext,
  showSidebarButton,
  active,
  inset,
  onFind,
}: {
  thread: ThreadShell;
  project?: ProjectShell | null;
  width: number;
  primary: boolean;
  split: boolean;
  contextOpen: boolean;
  onToggleContext?:()=>void;
  showSidebarButton: boolean;
  active: boolean;
  inset: string;
  onFind: () => void;
}) {
  const compact = width < 620;
  const scratch = isScratchProject(project);
  const projectMono = !scratch && project ? getProjectMonogram(project) : null;
  const moveWorkspace = () => workspaceStore.setActiveModal("move-workspace", thread.id);
  const inspector = (label: string, icon: LucideIcon, shortcut: string, tab: InspectorTab): Action => ({
    label,
    icon,
    shortcut,
    run: () => workspaceStore.toggleInspector(tab),
  });
  const tools = [
    inspector("Files", Folder, "gf", "files"),
    inspector("Browser", Globe, "gb", "browser"),
    inspector("Diff", FileDiff, "gd", "diff"),
    inspector("Terminal", Terminal, "gt", "terminal"),
  ];
  const more: Action[] = [
    { label: "Find in chat", icon: Search, shortcut: "Ctrl+f", run: onFind },
    {
      label: thread.pinnedAt ? "Unpin" : "Pin",
      icon: Pin,
      run: () => void workspaceStore.updateThread(thread.id, { type: "pin", pinned: !thread.pinnedAt }),
    },
    {
      label: thread.settledAt ? "Reopen" : "Settle",
      shortcut: "Space s",
      icon: CheckCircle2,
      run: () => void workspaceStore.updateThread(thread.id, { type: "settle", settled: !thread.settledAt }),
    },
    ...(!thread.settledAt
      ? [
          {
            label: "Settle & advance",
            shortcut: "Space S",
            icon: FastForward,
            run: () => {
              const handler = getSettleAndAdvanceHandler();
              if (handler) void handler(thread.id);
              else void workspaceStore.updateThread(thread.id, { type: "settle", settled: true });
            },
          } satisfies Action,
        ]
      : []),
    { label: "Fork thread", icon: GitFork, run: () => void workspaceStore.forkThread(thread.id) },
    { label: "Move to project…", icon: FolderInput, run: moveWorkspace },
  ];
  if(primary) more.push({label:"Customize thread details",icon: PanelRight,shortcut:"Space i",run:()=>workspaceStore.setActiveModal("details")});
  const branch = () => workspaceStore.setActiveModal("git-branch");
  if (compact) more.push({ label: "Switch branch", icon: GitBranch, run: branch });
  const hiddenCount = width < 420 ? tools.length : compact ? tools.length - 1 : 0;
  const visible = tools.slice(hiddenCount);
  more.push(...tools.slice(0, hiddenCount));
  const layout: Action = split
    ? { label: "Close split", icon: X, shortcut: "Ctrl+w c", run: () => workspaceStore.closeSplit() }
    : {
        label: "Split vertically",
        icon: Columns2,
        shortcut: "Space v",
        run: () => workspaceStore.splitVertical(),
      };
  const hideLayout = width < 360 && !split;
  if (hideLayout) more.push(layout);
  more.push({
    label: "Delete thread…",
    icon: Trash2,
    danger: true,
    separatorBefore: true,
    run: () => workspaceStore.requestDeleteThread(thread.id),
  });
  if (primary)
    visible.push({
      label: contextOpen ? "Hide thread details" : "Show thread details",
      icon: PanelRight,
      pressed: contextOpen,
      run: onToggleContext ?? (() => workspaceStore.toggleContextRail()),
    });
  const button = ({ icon: Icon, label, run, shortcut, pressed }: Action) => (
    <button
      key={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={iconButton}
      aria-pressed={pressed}
      onClick={run}
    >
      <Icon size={16} />
    </button>
  );
  return (
    <header
      className={`vi-drag-region h-[52px] shrink-0 flex items-center gap-2 border-b border-[var(--border)] px-2.5 bg-[var(--bg-sidebar)] ${inset}`}
    >
      {showSidebarButton && <SidebarToggle />}
      {split && (
        <span
          className={`rounded px-1.5 py-0.5 text-[11px] font-mono ${active ? "text-[var(--accent)] bg-[var(--accent-soft)]" : "text-[var(--text-muted)]"}`}
        >
          {primary ? "P1" : "P2"}
        </span>
      )}
      <h1
        title={thread.title}
        className="truncate min-w-0 text-[14px] font-semibold text-[var(--text-strong)]"
      >
        {thread.title}
      </h1>
      {width >= 480 && (
        scratch ? (
          <button
            type="button"
            title="Move this thread into a project"
            onClick={moveWorkspace}
            className="inline-flex items-center gap-1.5 shrink-0 rounded-full border border-dashed border-[var(--border)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)]/60 hover:bg-[var(--bg-hover)] hover:text-[var(--text-strong)] transition-colors"
          >
            <FolderPlus size={12} className="shrink-0" />
            <span className="whitespace-nowrap">Add to project</span>
          </button>
        ) : project && projectMono ? (
          <button
            type="button"
            title={`Project: ${project.title} · Click to move`}
            onClick={moveWorkspace}
            className="inline-flex items-center gap-1.5 shrink-0 max-w-[180px] rounded-full border border-[var(--border)]/80 bg-[var(--bg-panel)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-strong)] transition-colors"
          >
            <span
              className="inline-flex size-4 shrink-0 items-center justify-center rounded text-[9px] font-mono font-bold border"
              style={{
                backgroundColor: projectMono.bg,
                color: projectMono.fg,
                borderColor: projectMono.border,
              }}
            >
              {projectMono.initials}
            </span>
            <span className="truncate">{project.title}</span>
          </button>
        ) : null
      )}
      {!compact && (
        <button
          title="Switch branch (Space G)"
          onClick={branch}
          className="flex gap-1.5 items-center shrink-0 max-w-[26%] rounded-md px-2 py-1 hover:bg-[var(--bg-hover)] text-[var(--text-muted)] text-xs"
        >
          <GitBranch size={13} className="shrink-0" />
          <span className="truncate">{thread.branch || "Branch"}</span>
        </button>
      )}
      <div className="vi-no-drag ml-auto shrink-0 flex items-center">
        {visible.map(button)}
        <MoreActions actions={more} />
        {!hideLayout && button(layout)}
      </div>
    </header>
  );
}
