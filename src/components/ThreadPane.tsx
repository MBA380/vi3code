import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Brain,
  Pencil,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Columns2,
  FileDiff,
  GitBranch,
  GitFork,
  Globe,
  Folder,
  LoaderCircle,
  Mic,
  PanelRight,
  Paperclip,
  Pin,
  Send,
  Sparkles,
  Square,
  Terminal,
  X,
} from "lucide-react";
import type {
  ChatAttachmentInput,
  QueuedMessageView,
  ProjectShell,
  RuntimeMode,
  ThreadProjection,
  ThreadShell,
} from "../protocol/types";
import { deriveThreadExecution, workspaceStore } from "../state/store";
import {
  PcmVoiceRecorder,
  isBrowserSpeechAvailable,
  startBrowserSpeech,
  type BrowserSpeechHandle,
} from "../protocol/voice";
import type { VimMode } from "../vim/types";
import { ThreadContextRail } from "./ThreadContextRail";
import { TurnItemCard } from "./TurnItemCard";
import { buildTranscriptRows } from "./transcriptRows";

interface ThreadPaneProps {
  readonly paneId: "primary" | "secondary";
  readonly thread: ThreadShell | null;
  readonly project?: ProjectShell | null;
  readonly projection: ThreadProjection | null;
  readonly active: boolean;
  readonly vimMode: VimMode;
  readonly selectedIndex: number;
  readonly expandedItems: Readonly<Record<string, boolean>>;
  readonly isSplit: boolean;
  readonly isLeftmostHeader?: boolean;
  readonly isRightmostHeader?: boolean;
  readonly contextRailOpen?: boolean;
  readonly hostname?: string;
  readonly availableEditors?: ReadonlyArray<string>;
  readonly familyCandidates?: ReadonlyArray<ThreadShell>;
  readonly secondaryThreadId?: string | null;
  readonly composerInputRef?: React.RefObject<HTMLTextAreaElement | null>;
}

let attachmentSequence = 0;
const modes: RuntimeMode[] = [
  "full-access",
  "auto",
  "auto-accept-edits",
  "approval-required",
];
const pill =
  "rounded-full border border-[var(--border)] px-2 py-1 flex items-center gap-1 hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]";

interface ComposerDraft {
  draft: string;
  attachments: ChatAttachmentInput[];
  sending: boolean;
}

const emptyDraft: ComposerDraft = { draft: "", attachments: [], sending: false };
const drafts = new Map<string, ComposerDraft>();
const listeners = new Set<() => void>();
function subscribeDrafts(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function saveDraft(key: string, value: ComposerDraft) {
  if (value.draft || value.attachments.length || value.sending) drafts.set(key, value);
  else drafts.delete(key);
  listeners.forEach((notify) => notify());
}

export const ThreadPane: React.FC<ThreadPaneProps> = (props) => {
  const connection = useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().connection,
  );
  const envKey = connection.status === "connected"
    ? connection.mode + ":" + (connection.httpBaseUrl || connection.label)
    : connection.status;
  const draftKey = `${envKey}::${props.thread?.id ?? "none"}`;
  return <Pane key={draftKey} draftKey={draftKey} {...props} />;
};
const Pane: React.FC<ThreadPaneProps & { draftKey: string }> = ({
  draftKey,
  paneId,
  thread,
  project = null,
  projection,
  active,
  vimMode,
  selectedIndex,
  expandedItems,
  isSplit,
  isLeftmostHeader = false,
  isRightmostHeader = false,
  contextRailOpen = false,
  hostname,
  availableEditors,
  familyCandidates = [],
  secondaryThreadId = null,
  composerInputRef,
}) => {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [paneWidth, setPaneWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280,
  );
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (typeof w === "number" && w > 0) setPaneWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [thread?.id]);
  const showContextRail = paneId === "primary" && contextRailOpen && paneWidth >= 760;
  // Readers retain their original key. Only mounted subscribers see the result.
  const readDraft = () => drafts.get(draftKey) ?? emptyDraft;
  const { draft, attachments, sending } = useSyncExternalStore(subscribeDrafts, readDraft);
  function setDraft(text: string) {
    saveDraft(draftKey, { ...readDraft(), draft: text });
  }
  function setAttachments(update: (prev: ChatAttachmentInput[]) => ChatAttachmentInput[]) {
    const current = readDraft();
    saveDraft(draftKey, { ...current, attachments: update(current.attachments) });
  }
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const localInputRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = composerInputRef ?? localInputRef;

  const items = projection?.items ?? [];
  const execution = deriveThreadExecution(thread, projection);
  const running = execution.isWorking;
  const pendingRequestIds = projection?.runtimeRequests
    ? new Set([...execution.pendingApprovals, ...execution.pendingUserInputs].map(r => r.requestId))
    : undefined;
  const [tickNow, setTickNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTickNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const rows = buildTranscriptRows(items, expandedItems, tickNow, pendingRequestIds);
  const selectedRowId = rows[Math.min(selectedIndex, Math.max(0, rows.length - 1))]?.id ?? null;

  const isNearBottomRef = useRef(true);
  const previousIndex = useRef(selectedIndex);
  React.useLayoutEffect(() => {
    const scroller = scrollContainerRef.current;
    const moved = previousIndex.current !== selectedIndex;
    previousIndex.current = selectedIndex;
    if (!scroller) return;
    if (active && moved && selectedRowId) {
      isNearBottomRef.current = selectedIndex >= rows.length - 1;
      scroller.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(selectedRowId)}"]`)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    } else if (isNearBottomRef.current) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }, [active, selectedIndex, selectedRowId, rows.length, projection]);

  const cwd = workspaceStore.getThreadCwd(thread?.id ?? null);
  const picker = useRef<HTMLInputElement>(null);
  const [mention, setMention] = useState<{ query: string; end: number } | null>(
    null,
  );
  const [paths, setPaths] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const query = mention?.query;
  useEffect(() => {
    setPaths([]);
    setIndex(0);
    if (query === undefined) return;
    let active = true;
    const timer = setTimeout(() => {
      void workspaceStore
        .getBackend()
        ?.listFiles(cwd, query)
        .then((files) => {
          if (active)
            setPaths(
              files
                .filter((f) => f.kind === "file")
                .slice(0, 8)
                .map((f) => f.path),
            );
        })
        .catch(() => {
          if (active) setPaths([]);
        });
    }, 100);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cwd, query]);

  function trackMention(el: HTMLTextAreaElement) {
    const end = el.selectionStart;
    const match = el.value.slice(0, end).match(/(?:^|\s)@([^\s@]*)$/);
    setMention(
      match && end === el.selectionEnd ? { query: match[1], end } : null,
    );
  }
  function insert(path: string) {
    if (!mention) return;
    const before =
      draft.slice(0, mention.end - mention.query.length) + path + " ";
    setDraft(before + draft.slice(mention.end));
    setMention(null);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(before.length, before.length);
    });
  }
  function attach(files: File[]) {
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      const id = crypto.randomUUID?.() ?? String(++attachmentSequence);
      setAttachments((prev) => [
        ...prev,
        { id, name: file.name, mimeType: file.type, sizeBytes: file.size },
      ]);
      const reader = new FileReader();
      reader.onload = () => {
        if (!readDraft().attachments.some((a) => a.id === id)) return;
        setAttachments((prev) =>
          prev.map((a) =>
            a.id === id ? { ...a, dataUrl: String(reader.result) } : a,
          ),
        );
      };
      reader.onerror = () => {
        if (!readDraft().attachments.some((a) => a.id === id)) return;
        setAttachments((prev) => prev.filter((a) => a.id !== id));
        workspaceStore.pushToast("Could not read " + file.name, "error");
      };
      reader.readAsDataURL(file);
    }
  }
  const canSend =
    !sending &&
    (!!draft.trim() || attachments.length > 0) &&
    attachments.every((a) => a.dataUrl);
  const handleSend = async (steer = false) => {
    if (!thread || !canSend || readDraft().sending) return;
    const input = textareaRef.current;
    const pending = { draft, attachments, sending: true };
    saveDraft(draftKey, pending);
    try {
      const ok: unknown = await workspaceStore.sendMessage(thread.id, draft, {
        steer,
        attachments,
      });
      // Preserve edits made while awaiting the backend.
      if (ok !== true || readDraft() !== pending) return;
      saveDraft(draftKey, emptyDraft);
      if (!input?.isConnected || input !== textareaRef.current) return;
      setMention(null);
      if (document.activeElement === input) {
        input.blur();
        workspaceStore.setVimMode("NORMAL");
      }
    } catch (error) {
      workspaceStore.pushToast(String(error), "error");
    } finally {
      const current = readDraft();
      if (current.sending) saveDraft(draftKey, { ...current, sending: false });
    }
  };
  const injection = useSyncExternalStore(workspaceStore.subscribe, () =>
    thread ? workspaceStore.getState().composerInjections[thread.id] : undefined);
  const focusRequest = useSyncExternalStore(workspaceStore.subscribe, () =>
    workspaceStore.getState().focusComposerRequest);
  const voiceToggleRequest = useSyncExternalStore(workspaceStore.subscribe, () =>
    workspaceStore.getState().voiceToggleRequest);
  const providers = useSyncExternalStore(workspaceStore.subscribe, () => workspaceStore.getState().serverConfig?.providers);
  const threadId = thread?.id;

  // Auto-focus composer in INSERT mode after creating a new blank thread
  useEffect(() => {
    if (!threadId || !focusRequest || focusRequest.threadId !== threadId) return;
    workspaceStore.clearFocusComposerRequest(focusRequest.nonce);
    const timer = setTimeout(() => {
      textareaRef.current?.focus();
      workspaceStore.setVimMode("INSERT");
    }, 0);
    return () => clearTimeout(timer);
  }, [threadId, focusRequest, textareaRef]);

  // Voice dictation state (T3 Code native /api/voice/transcribe + Web Speech fallback)
  const [voiceState, setVoiceState] = useState<"idle" | "recording" | "transcribing">("idle");
  const [voiceSecs, setVoiceSecs] = useState(0);
  const pcmRecorderRef = useRef<PcmVoiceRecorder | null>(null);
  const browserSpeechRef = useRef<BrowserSpeechHandle | null>(null);

  useEffect(() => {
    if (voiceState !== "recording") {
      setVoiceSecs(0);
      return;
    }
    const timer = setInterval(() => setVoiceSecs((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [voiceState]);

  useEffect(() => {
    return () => {
      void pcmRecorderRef.current?.cancel();
      browserSpeechRef.current?.cancel();
    };
  }, []);

  const appendDictatedText = (spoken: string) => {
    const cleaned = spoken.trim();
    if (!cleaned) {
      workspaceStore.pushToast("No speech detected", "info");
      return;
    }
    const current = readDraft();
    const sep = current.draft && !/\s$/.test(current.draft) ? " " : "";
    const nextDraft = current.draft + sep + cleaned;
    saveDraft(draftKey, { ...current, draft: nextDraft });
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextDraft.length, nextDraft.length);
      workspaceStore.setVimMode("INSERT");
    });
  };

  const toggleVoiceDictation = async () => {
    if (voiceState === "transcribing") return;
    if (voiceState === "recording") {
      setVoiceState("transcribing");
      try {
        if (browserSpeechRef.current) {
          const handle = browserSpeechRef.current;
          browserSpeechRef.current = null;
          const text = await handle.stop();
          appendDictatedText(text);
        } else if (pcmRecorderRef.current) {
          const rec = pcmRecorderRef.current;
          pcmRecorderRef.current = null;
          const pcm = await rec.stop();
          const backend = workspaceStore.getBackend();
          if (backend?.transcribeVoice && pcm.length > 0) {
            const text = await backend.transcribeVoice(pcm);
            appendDictatedText(text);
          } else {
            workspaceStore.pushToast("Server speech transcription is not configured", "warning");
          }
        }
      } catch (err) {
        workspaceStore.pushToast(
          `Voice error: ${err instanceof Error ? err.message : String(err)}`,
          "error",
        );
      } finally {
        setVoiceState("idle");
      }
      return;
    }

    const backend = workspaceStore.getBackend();
    if (backend?.transcribeVoice) {
      try {
        const rec = new PcmVoiceRecorder();
        await rec.start();
        pcmRecorderRef.current = rec;
        setVoiceState("recording");
        return;
      } catch (err) {
        if (!isBrowserSpeechAvailable()) {
          workspaceStore.pushToast(
            `Microphone unavailable: ${err instanceof Error ? err.message : String(err)}`,
            "error",
          );
          return;
        }
      }
    }

    if (isBrowserSpeechAvailable()) {
      const handle = startBrowserSpeech();
      if (handle) {
        browserSpeechRef.current = handle;
        setVoiceState("recording");
        return;
      }
    }

    workspaceStore.pushToast("Voice dictation requires a microphone and T3 Code speech backend", "warning");
  };
  useEffect(() => {
    if (!threadId || !injection || workspaceStore.getState().composerInjections[threadId]?.nonce !== injection.nonce) return;
    const current = drafts.get(draftKey) ?? emptyDraft;
    saveDraft(draftKey, {
      ...current,
      draft: [current.draft, injection.text].filter(Boolean).join("\n\n"),
      attachments: [...current.attachments, ...(injection.attachments ?? [])],
    });
    workspaceStore.clearComposerInjection(threadId, injection.nonce);
    setMention(null);
    textareaRef.current?.focus();
    workspaceStore.setVimMode("INSERT");
  }, [injection, threadId, draftKey, textareaRef]);
  const toggleVoiceRef = useRef<() => void>(() => {});
  toggleVoiceRef.current = () => {
    void toggleVoiceDictation();
  };

  useEffect(() => {
    if (!threadId || !voiceToggleRequest || voiceToggleRequest.threadId !== threadId) return;
    workspaceStore.clearVoiceToggleRequest(voiceToggleRequest.nonce);
    toggleVoiceRef.current();
  }, [threadId, voiceToggleRequest]);

  const rawOptions = thread?.modelSelection?.options;
  const options = Array.isArray(rawOptions)
    ? Object.fromEntries(rawOptions.filter(o => typeof o?.id === "string").map(o => [o.id, o.value]))
    : rawOptions;
  const effort =
    options?.reasoningEffort ??
    options?.effort ??
    options?.reasoning_effort ??
    options?.thought_level;
  const providerId = thread?.providerInstanceId ?? thread?.modelSelection?.instanceId ?? thread?.modelSelection?.provider;
  const provider = providers?.find(p => p.instanceId === providerId) ??
    providers?.find(p => providerId && p.driverKind === providerId);
  const supported = provider?.supportedRuntimeModes;
  const available = supported ? modes.filter(mode => supported.includes(mode)) : modes;
  const currentMode = available.findIndex(mode => mode === thread?.runtimeMode);
  const nextMode = available[(currentMode + 1) % available.length];
  const headerInsetClasses = `${isLeftmostHeader ? "vi-desktop-left-inset" : ""} ${isRightmostHeader ? "vi-desktop-right-inset" : ""}`;
  if (!thread) {
    return (
      <section
        onClickCapture={() => workspaceStore.setActivePane(paneId)}
        className={`flex-1 min-w-0 flex flex-col bg-[var(--bg-app)] border-r border-[var(--border)] ${
          active ? "ring-1 ring-inset ring-[var(--border-focus)]/60" : ""
        }`}
      >
        <header
          className={`h-[52px] px-3 flex items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-panel)]/80 shrink-0 vi-drag-region ${headerInsetClasses}`}
        >
          <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-[var(--bg-elevated)] text-[var(--text-muted)]">
            {paneId === "primary" ? "P1" : "P2"}
          </span>
          <span className="text-xs font-mono text-[var(--text-muted)] truncate">
            vi3code
          </span>
        </header>
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6">
          <div className="max-w-sm space-y-3">
            <div className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] font-mono font-bold text-lg">
              v3
            </div>
            <h2 className="text-sm font-mono font-semibold text-[var(--text-primary)]">
              No thread selected
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Press{" "}
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] font-mono text-[var(--accent)]">
                Space Space
              </kbd>{" "}
              to fuzzy-jump to any thread, or{" "}
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] font-mono text-[var(--accent)]">
                Space w
              </kbd>{" "}
              to launch a new worktree thread.
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      ref={sectionRef}
      onClickCapture={() => workspaceStore.setActivePane(paneId)}
      className={`flex-1 min-w-0 flex flex-col bg-[var(--bg-app)] transition-colors ${
        isSplit && paneId === "primary" ? "border-r border-[var(--border)]" : ""
      } ${active ? "ring-1 ring-inset ring-[var(--border-focus)]/70" : ""}`}
    >
      {/* Pane Header — 52px T3 Code Desktop titleBarOverlay aligned */}
      <header
        className={`h-[52px] px-3 flex items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-panel)]/80 shrink-0 vi-drag-region ${headerInsetClasses}`}
      >
        <span
          className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 ${
            active
              ? "bg-[var(--accent)] text-[#0b0e14]"
              : "bg-[var(--bg-elevated)] text-[var(--text-muted)]"
          }`}
        >
          {paneId === "primary" ? "P1" : "P2"}
        </span>
        <h1 className="text-xs font-semibold text-[var(--text-primary)] truncate min-w-0">
          {thread.title}
        </h1>
        <button
          type="button"
          title="Switch branch"
          onClick={(e) => {
            e.stopPropagation();
            workspaceStore.setActiveModal("git-branch");
          }}
          className={pill + " vi-no-drag max-w-[32%] text-[10px] font-mono shrink-0 cursor-pointer"}
        >
          <GitBranch size={13} className="shrink-0 text-[var(--cyan)]" />
          <span className="truncate">{thread.branch || "Branch"}</span>
        </button>
        {thread.interactionMode === "plan" && (
          <span className="px-1.5 py-0.5 rounded bg-[var(--purple)]/20 text-[var(--purple)] font-mono text-[10px] font-semibold uppercase shrink-0">
            PLAN
          </span>
        )}

        <div className="ml-auto flex items-center gap-1 shrink-0 vi-no-drag">
          <button
            type="button"
            className="vi-no-drag p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
            title="Fork thread"
            onClick={(e) => {
              e.stopPropagation();
              void workspaceStore.forkThread(thread.id);
            }}
          >
            <GitFork size={14} />
          </button>
          <button
            type="button"
            className="vi-no-drag p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
            title="Browser (gb)"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.setActivePane(paneId);
              workspaceStore.toggleInspector("browser");
            }}
          >
            <Globe size={14} />
          </button>
          <button
            type="button"
            className="vi-no-drag p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
            title="Files"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.setActivePane(paneId);
              workspaceStore.toggleInspector("files");
            }}
          >
            <Folder size={14} />
          </button>
          <button
            type="button"
            title="Toggle Pin (p)"
            onClick={(e) => {
              e.stopPropagation();
              void workspaceStore.updateThread(thread.id, {
                type: "pin",
                pinned: !thread.pinnedAt,
              });
            }}
            className={`p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer ${
              thread.pinnedAt
                ? "text-[var(--amber)]"
                : "text-[var(--text-muted)]"
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title="Settle Thread (Space s)"
            onClick={(e) => {
              e.stopPropagation();
              void workspaceStore.updateThread(thread.id, {
                type: "settle",
                settled: !thread.settledAt,
              });
            }}
            className={`p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer ${
              thread.settledAt
                ? "text-[var(--green)]"
                : "text-[var(--text-muted)]"
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title="Diff Inspector (gd / Space d)"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.setActivePane(paneId);
              workspaceStore.toggleInspector("diff");
            }}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
          >
            <FileDiff className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title="Terminal Drawer (gt / Space t)"
            onClick={(e) => {
              e.stopPropagation();
              workspaceStore.setActivePane(paneId);
              workspaceStore.toggleInspector("terminal");
            }}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
          >
            <Terminal className="w-3.5 h-3.5" />
          </button>

          {paneId === "primary" && (
            <button
              type="button"
              title={contextRailOpen ? "Hide Thread Context Rail" : "Show Thread Context Rail"}
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.toggleContextRail();
              }}
              className={`p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer ${
                contextRailOpen
                  ? "text-[var(--accent)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <PanelRight className="w-3.5 h-3.5" />
            </button>
          )}

          {!isSplit ? (
            <button
              type="button"
              title="Split Vertical (Ctrl+w v / Space v)"
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.splitVertical();
              }}
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              title="Close Split (Ctrl+w c)"
              onClick={(e) => {
                e.stopPropagation();
                workspaceStore.setActivePane(paneId);
                workspaceStore.closeSplit();
              }}
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--red)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Main Body: Centered Reading Column + Optional T3 Code Context Rail */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {/* Transcript Scroll Area — centered reading column matching T3 Code */}
          <div
            ref={scrollContainerRef}
            onScroll={({ currentTarget: el }) => {
              isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            }}
            data-scroll-pane={paneId}
            className="flex-1 overflow-y-auto px-4 sm:px-6 py-4"
          >
            <div className="max-w-[760px] mx-auto w-full space-y-2.5">
              {rows.length === 0 && !execution.queuedMessages.length && !execution.pendingApprovals.length && !execution.latestRunError && !execution.latestTerminalNotice ? (
                <div className="py-12 text-center text-xs font-mono text-[var(--text-muted)]">
                  Empty thread · press <kbd className="text-[var(--accent)]">i</kbd>{" "}
                  to start prompting in{" "}
                  <span className="text-[var(--cyan)]">
                    {thread.branch ?? "workspace"}
                  </span>
                  .
                </div>
              ) : (
                rows.map((row, idx) => {
                  const isSelected = active && idx === Math.min(selectedIndex, rows.length - 1);
                  if (row.kind === "workgroup") {
                    const { group, expanded } = row;
                    return (
                      <div key={row.id}>
                        <div
                          data-item-id={row.id}
                          onClick={() => {
                            workspaceStore.setActivePane(paneId);
                            workspaceStore.setItemCursor(paneId, idx);
                            workspaceStore.toggleItemExpanded(row.id);
                          }}
                          className={`group select-none cursor-pointer rounded-md px-2 pt-1.5 pb-2 border-b border-[var(--border)]/80 transition-colors ${
                            isSelected
                              ? "ring-1 ring-[var(--border-focus)] bg-[var(--accent-soft)]/30"
                              : "hover:bg-[var(--bg-hover)]/35"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-[13px] text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]">
                            {group.isRunning && (
                              <span className="w-1.5 h-1.5 rounded-full bg-[var(--amber)] animate-pulse mr-0.5 shrink-0" />
                            )}
                            <span className={group.isRunning ? "text-[var(--text-secondary)]" : ""}>
                              {group.label}
                            </span>
                            {expanded ? (
                              <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-75" />
                            )}
                            {group.timeLabel && (
                              <span className="ml-auto font-mono text-[11px] text-[var(--text-muted)]/85 shrink-0">
                                {group.timeLabel}
                              </span>
                            )}
                          </div>
                        </div>
                        {!expanded && group.isRunning && group.livePreviews.map(line => (
                          <div key={line.kind} className="mt-1.5 flex items-center gap-2 px-2 text-xs text-[var(--text-muted)]">
                            {line.kind === "reasoning" ? <Brain size={13} /> : <Terminal size={13} />}
                            <span className="truncate">{line.text}</span>
                          </div>
                        ))}
                      </div>
                    );
                  }
                  const item = row.item;
                  return (
                    <div key={row.id} className={row.nested ? "pl-1 -mt-1" : ""}>
                      <TurnItemCard
                        item={item}
                        compact={row.nested}
                        selected={isSelected}
                        expanded={Boolean(expandedItems[item.id])}
                        onSelect={() => {
                          workspaceStore.setActivePane(paneId);
                          workspaceStore.setItemCursor(paneId, idx);
                        }}
                        onToggleExpand={() => workspaceStore.toggleItemExpanded(item.id)}
                        threadId={thread.id}
                        cwd={cwd}
                        onOpenThread={(id, split) =>
                          workspaceStore.openThread(id, { focus: true, split })
                        }
                        onApprove={(id, decision, feedback) =>
                          void workspaceStore.respondToRequest(
                            thread.id,
                            id,
                            decision,
                            feedback,
                          )
                        }
                        onRespondInput={(id, answers) =>
                          void workspaceStore.respondToRequest(
                            thread.id,
                            id,
                            "accept",
                            undefined,
                            answers,
                          )
                        }
                        onRollbackCheckpoint={(scope, id) =>
                          void workspaceStore.rollbackCheckpoint(thread.id, scope, id)
                        }
                        onImplementPlan={async () => {
                          const planId = (item.type === "proposed_plan" && item.planId) || projection?.plans?.at(-1)?.id;
                          // The store wrapper swallows update failures. Only send after success.
                          const backend = workspaceStore.getBackend();
                          if (!backend) return;
                          try {
                            await backend.updateThread(thread.id, { type: "interactionMode", mode: "default" });
                          } catch (error) {
                            workspaceStore.pushToast(`Could not switch interaction mode: ${String(error)}`, "error");
                            return;
                          }
                          await workspaceStore.sendMessage(
                            thread.id,
                            "Proceed with implementing the proposed plan.",
                            { sourcePlanRef: planId ? { threadId: thread.id, planId } : undefined },
                          );
                        }}
                      />
                    </div>
                  );
                })
              )}
              {execution.pendingApprovals.filter(a => !a.hasTurnItem).map(a => (
                <div key={a.requestId} className="rounded-xl border border-[var(--amber)]/40 p-3 text-sm">
                  <p className="whitespace-pre-wrap break-words">{a.detail || a.reason || a.requestKind}</p>
                  {a.responseCapability === "not_resumable" ? (
                    <p className="mt-2 text-xs text-[var(--text-muted)]">This approval can no longer be resumed.</p>
                  ) : (
                    <div className="mt-2 flex flex-wrap gap-2 text-xs">
                      {([["accept", "Approve"], ["acceptForSession", "Allow Session"], ["decline", "Decline"]] as const)
                        .map(([decision, label]) => (
                          <button key={decision} className={pill}
                            onClick={() => void workspaceStore.respondToRequest(thread.id, a.requestId, decision)}>
                            {label}
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              ))}
              {execution.latestRunError ? (
                <div role="alert" className="rounded-xl border border-[var(--red)]/40 bg-[var(--red-soft)] p-3 text-sm whitespace-pre-wrap break-words text-[var(--red)]">
                  {execution.latestRunError}
                </div>
              ) : execution.latestTerminalNotice && (
                <p className="px-2 text-xs text-[var(--text-muted)]">{execution.latestTerminalNotice}</p>
              )}
              {execution.isHeldQueue && (
                <div className="flex items-center justify-between rounded-lg bg-[var(--amber)]/10 px-3 py-2 text-xs text-[var(--amber)]">
                  Queue paused
                  <button className={pill} onClick={() => void workspaceStore.resumeQueue(thread.id)}>Resume</button>
                </div>
              )}
              {execution.queuedMessages.map((qm, qIdx) => (
                <QueuedBubble key={qm.runId} threadId={thread.id} qm={qm} first={qIdx === 0} />
              ))}
            </div>
          </div>

          {/* Composer — centered reading column matching T3 Code */}
          <div className="px-4 sm:px-6 pb-3.5 pt-2 shrink-0">
            <div className="max-w-[760px] mx-auto w-full">
              <div
                className={`relative rounded-xl border transition-colors bg-[var(--bg-elevated)] ${
                  active && vimMode === "INSERT"
                    ? "border-[var(--green)] ring-1 ring-[var(--green)]/30"
                    : "border-[var(--border)]"
                }`}
              >
          {mention && paths.length > 0 && (
            <div className="absolute bottom-full mb-2 z-20 w-full rounded-lg border border-[var(--border)] shadow-xl bg-[var(--bg-panel)] p-1 max-h-56 overflow-y-auto">
              {paths.map((path, i) => (
                <button
                  key={path}
                  ref={(el) => {
                    if (i === index) el?.scrollIntoView({ block: "nearest" });
                  }}
                  className={
                    "block w-full truncate text-left px-2 py-1 font-mono text-xs rounded hover:bg-[var(--bg-hover)] " +
                    (index === i
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "")
                  }
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insert(path)}
                >
                  {path}
                </button>
              ))}
            </div>
          )}
          <input
            ref={picker}
            hidden
            type="file"
            accept="image/*"
            multiple
            onChange={(e) => {
              attach(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          {attachments.length > 0 && (
            <div className="flex gap-2 px-2 pt-2 flex-wrap">
              {attachments.map((a) => (
                <button
                  title={"Remove " + a.name}
                  className={pill + " text-xs"}
                  key={a.id}
                  onClick={() =>
                    setAttachments((prev) => prev.filter((x) => x.id !== a.id))
                  }
                >
                  {a.dataUrl ? (
                    <img
                      className="w-9 h-9 rounded object-cover"
                      alt={a.name}
                      src={a.dataUrl}
                    />
                  ) : (
                    "Reading…"
                  )}
                  <X size={13} />
                </button>
              ))}
            </div>
          )}
          <textarea
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files).filter((f) =>
                f.type.startsWith("image/"),
              );
              if (files.length) {
                e.preventDefault();
                attach(files);
              }
            }}
            onSelect={(e) => trackMention(e.currentTarget)}
            ref={textareaRef}
            rows={2}
            value={draft}
            onFocus={() => {
              workspaceStore.setActivePane(paneId);
              workspaceStore.setVimMode("INSERT");
            }}
            onBlur={() => {
              setMention(null);
              if (workspaceStore.getState().vimMode === "INSERT") {
                workspaceStore.setVimMode("NORMAL");
              }
            }}
            onChange={(e) => {
              setDraft(e.target.value);
              trackMention(e.currentTarget);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.shiftKey &&
                  !draft.trim() && !attachments.length && execution.queuedMessages[0]) {
                e.preventDefault();
                void workspaceStore.sendQueuedNow(thread.id, execution.queuedMessages[0].runId);
                return;
              }
              if (
                mention &&
                paths.length &&
                ["ArrowDown", "ArrowUp", "Tab", "Enter", "Escape"].includes(
                  e.key,
                ) &&
                !e.shiftKey &&
                !e.ctrlKey &&
                !e.metaKey
              ) {
                e.preventDefault();
                e.stopPropagation();
                if (e.key === "Escape") setMention(null);
                else if (e.key === "ArrowDown" || e.key === "ArrowUp")
                  setIndex(
                    (index + (e.key === "ArrowDown" ? 1 : -1) + paths.length) %
                      paths.length,
                  );
                else insert(paths[index]);
                return;
              }

              if (e.key === "Escape" || (e.ctrlKey && e.key === "[")) {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.blur();
                workspaceStore.setVimMode("NORMAL");
                return;
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend(running && (e.ctrlKey || e.metaKey));
              }
            }}
            placeholder={
              active && vimMode === "INSERT"
                ? running
                  ? "Enter to queue · Ctrl+Enter to steer"
                  : "Type prompt... (Enter to send · Shift+Enter newline · Esc for NORMAL)"
                : "Press [i] to compose · [Space] leader · [:] command"
            }
            className="w-full bg-transparent px-3 pt-2.5 pb-1 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none resize-none font-sans"
          />
          <div className="px-2.5 pb-2 flex flex-wrap gap-1.5 items-center text-[10.5px] font-mono text-[var(--text-muted)]">
            <button
              title="Attach images"
              className="p-1"
              onClick={() => picker.current?.click()}
            >
              <Paperclip size={14} />
            </button>
            <button
              className={pill + " max-w-full"}
              title="Model and options (Space m)"
              onClick={() => workspaceStore.setActiveModal("models")}
            >
              <Sparkles className="text-[var(--purple)] shrink-0" size={12} />
              <span className="truncate">
                {thread.modelSelection?.model ?? "default"}
              </span>
              {typeof effort === "string" && (
                <span className="text-[var(--cyan)]">{effort}</span>
              )}
            </button>
            <button
              disabled={available.length <= 1}
              title={available.length > 1 ? "Switch runtime to " + nextMode : "Runtime fixed by provider"}
              className={pill}
              onClick={() =>
                void workspaceStore.updateThread(thread.id, {
                  type: "runtimeMode",
                  mode: nextMode,
                })
              }
            >
              {available.length === 1 ? available[0] : thread.runtimeMode ?? "Runtime"}
            </button>
            <button
              className={pill}
              title="Toggle plan mode (Space p)"
              onClick={() =>
                void workspaceStore.updateThread(thread.id, {
                  type: "interactionMode",
                  mode: thread.interactionMode === "plan" ? "default" : "plan",
                })
              }
            >
              {thread.interactionMode === "plan" ? "Plan" : "Default"}
            </button>
            <div className="ml-auto flex items-center gap-1.5">
              {running && (
                <button
                  className={pill + " disabled:opacity-40"}
                  title="Steer (Ctrl+Enter)"
                  disabled={!canSend}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => handleSend(true)}
                >
                  Steer
                </button>
              )}
              {(running || execution.interruptibleRun !== null || execution.pendingStopRequest) && (
                <button
                  type="button"
                  disabled={execution.pendingStopRequest}
                  onClick={() => void workspaceStore.stopThread(thread.id)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--red-soft)] text-[var(--red)] hover:opacity-90 cursor-pointer"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  {execution.pendingStopRequest ? "Stopping…" : "Stop [S]"}
                </button>
              )}
              <button
                type="button"
                title={
                  voiceState === "recording"
                    ? "Stop recording & transcribe (Alt+v)"
                    : voiceState === "transcribing"
                      ? "Transcribing..."
                      : "Voice dictation (Alt+v)"
                }
                disabled={voiceState === "transcribing"}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void toggleVoiceDictation()}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-full border transition-colors cursor-pointer ${
                  voiceState === "recording"
                    ? "bg-[var(--red-soft)] border-[var(--red)] text-[var(--red)]"
                    : voiceState === "transcribing"
                      ? "bg-[var(--accent-soft)] border-[var(--accent)]/60 text-[var(--accent)]"
                      : "border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {voiceState === "transcribing" ? (
                  <LoaderCircle className="w-3 h-3 animate-spin" />
                ) : voiceState === "recording" ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-[var(--red)] animate-pulse" />
                    <span>{voiceSecs}s</span>
                  </>
                ) : (
                  <Mic className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                disabled={!canSend}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handleSend()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--accent)] text-[var(--bg-status)] font-semibold disabled:opacity-35 hover:opacity-90 cursor-pointer"
              >
                <Send className="w-3 h-3" />
                {running ? "Queue" : "Send"}
              </button>
            </div>
          </div>
              </div>
            </div>
          </div>
        </div>

        {showContextRail && (
          <ThreadContextRail
            thread={thread}
            project={project}
            projection={projection}
            cwd={cwd}
            hostname={hostname}
            availableEditors={availableEditors}
            familyCandidates={familyCandidates}
            secondaryThreadId={secondaryThreadId}
          />
        )}
      </div>
    </section>
  );
};

function QueuedBubble({ threadId, qm, first }: {
  threadId: string;
  qm: QueuedMessageView;
  first: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving || !editDraft.trim()) return;
    setSaving(true);
    try {
      if (await workspaceStore.editQueuedRun(threadId, qm.runId, editDraft)) setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className={`ml-auto ${editing ? "w-full" : "w-fit"} max-w-[82%] rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-panel)]/45 px-4 py-2.5 text-[14px] leading-relaxed text-[var(--text-primary)]`}>
        {qm.attachments.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {qm.attachments.map((a, index) => (
              <span key={a.id ?? index} title={a.path} className="flex min-w-0 items-center gap-1 rounded bg-[var(--bg-hover)] px-2 py-1 text-xs">
                <Paperclip size={12} />
                <span className="truncate">{a.name || a.path || "Attachment"}</span>
              </span>
            ))}
          </div>
        )}
        {editing ? (
          <>
            <textarea
              autoFocus
              aria-label="Edit queued message"
              className="w-full resize-y bg-transparent outline-none"
              value={editDraft}
              disabled={saving}
              onChange={e => setEditDraft(e.target.value)}
              onKeyDown={e => {
                e.stopPropagation();
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") setEditing(false);
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void save();
                }
              }}
            />
            <div className="flex justify-end gap-2 text-xs">
              <button className={pill} disabled={saving || !editDraft.trim()} onClick={save}>Save (Enter)</button>
              <button className={pill} disabled={saving} onClick={() => setEditing(false)}>Cancel (Esc)</button>
            </div>
          </>
        ) : <div className="whitespace-pre-wrap break-words">{qm.text}</div>}
      </div>
      {!editing && (
        <div className="mt-1 flex items-center justify-end gap-2 text-[11.5px] text-[var(--text-muted)]">
          <button onClick={() => void workspaceStore.sendQueuedNow(threadId, qm.runId)}>
            ↑ Send now {first && <kbd className="ml-1 opacity-75">Ctrl ↵</kbd>}
          </button>
          <button aria-label="Edit queued message" onClick={() => {
            setEditDraft(qm.text);
            setEditing(true);
          }}><Pencil size={13} /></button>
          <button aria-label="Cancel queued message" onClick={() => void workspaceStore.cancelQueuedRun(threadId, qm.runId)}>
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
