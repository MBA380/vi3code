import { AudioNote, Wave } from "./AudioNote";
import { rawAudioChoice, devicePreferences, useDevicePreferences } from "../state/preferences";
import { PermissionMenu } from "./PermissionMenu";
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowDown,
  Brain,
  ClipboardList,

  SquarePen,
  Search,
  Pencil,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  Mic,
  Paperclip,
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
import { LATEST_ROW, deriveThreadExecution, workspaceStore } from "../state/store";
import {
  PcmVoiceRecorder, recordingAttachment,
  isBrowserSpeechAvailable,
  startBrowserSpeech,
  type BrowserSpeechHandle,
} from "../protocol/voice";
import type { VimMode } from "../vim/types";
import { ThreadToolbar, SidebarToggle } from "./ThreadToolbar";
import { TranscriptFind, type FindHandle } from "./TranscriptFind";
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
  readonly findRef?: React.RefObject<FindHandle | null>;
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
  findRef,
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
  const preferences = useDevicePreferences();
  const activeRunStartedAt =
    execution.activeRun?.workStartedAt ??
    execution.activeRun?.startedAt ??
    execution.activeRun?.requestedAt ??
    thread?.activityRunStartedAt ??
    thread?.latestRunStartedAt ??
    thread?.latestRunRequestedAt ??
    null;
  const activeRunWaiting =
    thread?.status === "waiting" ||
    execution.pendingApprovals.length > 0 ||
    execution.pendingUserInputs.length > 0;
  const rows = buildTranscriptRows(
    items,
    expandedItems,
    tickNow,
    pendingRequestIds,
    preferences.timestampFormat,
    running ? { running: true, waiting: activeRunWaiting, startedAt: activeRunStartedAt } : undefined,
  );
  const selectedRowId = rows[Math.min(selectedIndex, Math.max(0, rows.length - 1))]?.id ?? null;

  const isNearBottomRef = useRef(true);
  const [showLatest, setShowLatest] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const jumpToLatest = () => {
    const el = scrollContainerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    isNearBottomRef.current = true;
    setShowLatest(false);
    workspaceStore.setItemCursor(paneId, LATEST_ROW);
  };
  React.useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !contentRef.current) return;
    // Late media, folded work and a growing composer all change the scroll range.
    const observer = new ResizeObserver(() => {
      if (isNearBottomRef.current) el.scrollTop = el.scrollHeight;
      setShowLatest(el.scrollHeight - el.clientHeight - el.scrollTop > 80);
    });
    observer.observe(el);
    observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, [thread?.id]);
  const previousIndex = useRef(selectedIndex);
  React.useLayoutEffect(() => {
    const scroller = scrollContainerRef.current;
    const moved = previousIndex.current !== selectedIndex;
    previousIndex.current = selectedIndex;
    if (!scroller) return;
    if (active && moved && selectedRowId && selectedIndex !== LATEST_ROW) {
      scroller.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(selectedRowId)}"]`)
        ?.scrollIntoView({ block: "nearest" });
      isNearBottomRef.current = selectedIndex >= rows.length - 1 &&
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 24;
    } else if (moved && selectedIndex === LATEST_ROW) {
      isNearBottomRef.current = true;
      scroller.scrollTop = scroller.scrollHeight;
    }
  }, [active, selectedIndex, selectedRowId, rows.length]);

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
  const [voiceState, setVoiceState] = useState<"idle" | "starting" | "recording" | "transcribing">("idle");
  const [levels,setLevels]=useState<number[]>(Array(48).fill(0));
  const captureRaw=useRef(false);
  const width = preferences.chatWidth==="full"?"100%":preferences.chatWidth==="wide"?1024:760;
  const requiresModifier = preferences.sendShortcut==="mod-enter" ||
    (preferences.sendShortcut==="mod-enter-multiline" && draft.includes("\n"));
  const defaultSteer = running && preferences.followUpBehavior==="steer";
  const recordingNote = voiceState==="recording" && captureRaw.current;
  const canSend = (voiceState==="idle" || recordingNote) &&
    !sending &&
    (recordingNote || !!draft.trim() || attachments.length > 0) &&
    attachments.every((a) => a.dataUrl);
  const handleSend = async (steer = defaultSteer) => {
    if (!thread || !canSend || readDraft().sending) return;
    const input = textareaRef.current;
    if(recordingNote && !await toggleVoiceDictation())return;
    const pending = { ...readDraft(), sending: true };
    saveDraft(draftKey, pending);
    try {
      const ok: unknown = await workspaceStore.sendMessage(thread.id, pending.draft, {
        steer,
        attachments: pending.attachments,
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
    if (!textareaRef.current || !active) return;
    textareaRef.current.focus();
    workspaceStore.clearFocusComposerRequest(focusRequest.nonce);
  }, [active, threadId, focusRequest, textareaRef]);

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
      pcmRecorderRef.current=null;
      browserSpeechRef.current?.cancel();
    };
  }, []);

  useEffect(()=>{
    if(voiceState!=="recording" || !active)return;
    function discard(e:KeyboardEvent) {
      if(e.key!=="Escape" || workspaceStore.getState().activeModal)return;
      e.preventDefault();e.stopImmediatePropagation();
      void pcmRecorderRef.current?.cancel();
      pcmRecorderRef.current=null;
      browserSpeechRef.current?.cancel();
      browserSpeechRef.current=null;
      setVoiceState("idle");
    }
    window.addEventListener("keydown",discard,true);
    return ()=>window.removeEventListener("keydown",discard,true);
  },[voiceState,active]);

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
    if (voiceState === "starting" || voiceState === "transcribing") return;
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
          if(captureRaw.current){
            const note=await recordingAttachment(pcm);
            setAttachments(prev=>[...prev,note]);
            textareaRef.current?.focus();
            return true;
          } else if (backend?.transcribeVoice && pcm.length > 0) {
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
    captureRaw.current = rawEnabled;
    if (rawEnabled || backend?.transcribeVoice) {
      const rec = new PcmVoiceRecorder();
      pcmRecorderRef.current=rec;
      setVoiceState("starting");
      setLevels(Array(48).fill(0));
      try {
        await rec.start(chunk=>setLevels(prev=>[...prev.slice(chunk.length),...chunk]),devicePreferences().voiceMicrophones?.[0]?.deviceId);
        if (pcmRecorderRef.current!==rec) {await rec.cancel();return;}
        setVoiceState("recording");
        return;
      } catch (err) {
        await rec.cancel();
        pcmRecorderRef.current=null;
        setVoiceState("idle");
        if (rawEnabled || !isBrowserSpeechAvailable()) {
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
  const providerId = thread?.modelSelection?.instanceId ?? thread?.providerInstanceId ?? thread?.modelSelection?.provider;
  const provider = providers?.find(p => p.instanceId === providerId) ??
    providers?.find(p => providerId && p.driverKind === providerId);
  const model = provider?.models.find(m=>m.id===thread?.modelSelection?.model);
  const rawEnabled = model?.supportsAudioInput===true && rawAudioChoice()!=="false";
  const supported = provider?.supportedRuntimeModes;
  const available = supported ? modes.filter(mode => supported.includes(mode)) : modes;
  const currentMode = available.length === 1 ? available[0] : thread?.runtimeMode;
  const showSidebarButton = paneId === "primary" && isLeftmostHeader;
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
          {showSidebarButton && <SidebarToggle />}
          <span className="text-sm font-semibold">vi3code</span>
        </header>
        <div className="flex-1 flex flex-col items-center justify-center p-4">
          <div className="w-full max-w-xs space-y-2">
            <h2 className="mb-5 text-center text-xl font-semibold text-[var(--text-strong)]">Start a conversation</h2>
            <button className="vi-start" onClick={() => workspaceStore.setActiveModal("new-thread")}>
              <SquarePen size={16} />New thread<kbd>Space n</kbd>
            </button>
            <button className="vi-start" onClick={() => workspaceStore.setActiveModal("fuzzy")}>
              <Search size={16} />Find a thread<kbd>Space Space</kbd>
            </button>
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
      <ThreadToolbar thread={thread} width={paneWidth} primary={paneId === "primary"}
        active={active} split={isSplit} contextOpen={contextRailOpen}
        onFind={() => findRef?.current?.open()} showSidebarButton={showSidebarButton} inset={headerInsetClasses} />

      {/* Main Body: Centered Reading Column + Optional T3 Code Context Rail */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <TranscriptFind paneId={paneId} scroller={scrollContainerRef} ref={findRef} />
          {/* Transcript Scroll Area — centered reading column matching T3 Code */}
          <div
            ref={scrollContainerRef}
            onScroll={({ currentTarget: el }) => {
              const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
              isNearBottomRef.current = distance <= 24;
              setShowLatest(distance > 80);
            }}
            data-scroll-pane={paneId}
            className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6 py-5"
          >
            <div ref={contentRef} style={{maxWidth:width}} className="mx-auto w-full space-y-3">
              {rows.length === 0 && !execution.queuedMessages.length && !execution.pendingApprovals.length && !execution.latestRunError && !execution.latestTerminalNotice ? (
                <div className="pt-[12vh] text-center">
                  {!projection ? (
                    <p role="status" className="text-sm text-[var(--text-muted)]">Loading conversation…</p>
                  ) : (
                    <>
                      <h2 className="text-xl font-semibold text-[var(--text-strong)]">What are you working on?</h2>
                      <p className="mt-2 text-sm text-[var(--text-muted)] break-words">{project?.title || "Workspace"}{thread.branch && ` · ${thread.branch}`}</p>
                      <div className="mt-5 flex flex-wrap justify-center gap-2 text-xs">
                        <button className={pill} onClick={() => textareaRef.current?.focus()}>Write a prompt <kbd>i</kbd></button>
                        <button className={pill} onClick={() => workspaceStore.setActiveModal("models")}>Choose model <kbd>Space m</kbd></button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                rows.map((row, idx) => {
                  const isSelected = active && vimMode === "NORMAL" && idx === Math.min(selectedIndex, rows.length - 1);
                  if (row.kind === "workgroup") {
                    const { group, expanded } = row;
                    const expandable = group.items.length > 0;
                    return (
                      <div key={row.id} data-live-workgroup={group.isRunning ? "true" : undefined}>
                        <div
                          data-item-id={row.id}
                          onClick={() => {
                            workspaceStore.setActivePane(paneId);
                            workspaceStore.setItemCursor(paneId, idx);
                            if (expandable) workspaceStore.toggleItemExpanded(row.id);
                          }}
                          className={`group select-none ${expandable ? "cursor-pointer" : "cursor-default"} rounded-md px-2 pt-1.5 pb-2 border-b border-[var(--border)]/80 transition-colors ${
                            isSelected
                              ? "ring-1 ring-[var(--border-focus)] bg-[var(--accent-soft)]/30"
                              : expandable
                                ? "hover:bg-[var(--bg-hover)]/35"
                                : ""
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-[13px] text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]">
                            <span className={group.isRunning ? "text-[var(--text-secondary)] tabular-nums" : "tabular-nums"}>
                              {group.label}
                            </span>
                            {expandable && (expanded ? (
                              <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-75" />
                            ))}
                            {group.timeLabel && (
                              <span className="ml-auto font-mono text-[11px] text-[var(--text-muted)]/85 shrink-0">
                                {group.timeLabel}
                              </span>
                            )}
                          </div>
                        </div>
                        {!expanded && group.isRunning && group.livePreviews.length > 0 && (
                          <div className="mt-2 space-y-1.5 px-2">
                            {group.livePreviews.map((line, lineIdx) => (
                              <div
                                key={`${line.kind}-${lineIdx}`}
                                data-live-preview={line.kind}
                                className={`flex items-center gap-2 text-[13px] ${
                                  line.kind === "thinking"
                                    ? "text-[var(--text-muted)] motion-safe:animate-pulse"
                                    : "text-[var(--text-secondary)]"
                                }`}
                              >
                                {line.kind === "reasoning" || line.kind === "thinking" ? (
                                  <Brain size={14} className="shrink-0 opacity-80" />
                                ) : (
                                  <Terminal size={14} className="shrink-0 opacity-80" />
                                )}
                                <span className="truncate">{line.text}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  }
                  const item = row.item;
                  return (
                    <div key={row.id} className={row.nested ? "pl-1 -mt-1" : ""}>
                      <TurnItemCard
                        item={item}
                        checkpoint={row.checkpoint}
                        timestampFormat={preferences.timestampFormat}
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
          <div className="relative px-3 sm:px-5 pb-3.5 pt-2 shrink-0">
            {voiceState==="recording" && <div className="vi-live" role="status" aria-label="Recording · Escape to discard"><Wave levels={levels}/></div>}
            {showLatest && !mention && voiceState!=="recording" && (
              <button onClick={jumpToLatest} title="Jump to latest (G)"
                className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--bg-elevated)] shadow-lg hover:bg-[var(--bg-hover)] text-xs py-1.5 px-3">
                <ArrowDown size={14} /> Latest <kbd className="text-[var(--text-muted)]">G</kbd>
              </button>
            )}
            <div style={{maxWidth:width}} className="mx-auto w-full">
              <div
                className={`vi-composer relative rounded-2xl border transition-colors bg-[var(--bg-panel)] shadow-sm ${
                  active && vimMode === "INSERT"
                    ? "border-[var(--accent)]/70 ring-2 ring-[var(--accent-soft)]"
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
          {attachments.some(a=>!a.mimeType.startsWith("audio/")) && (
            <div className="flex gap-2 px-2 pt-2 overflow-x-auto">
              {attachments.filter(a=>!a.mimeType.startsWith("audio/")).map((a) => (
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
                  voiceState==="idle" && !draft.trim() && !attachments.length && execution.queuedMessages[0]) {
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
              if (e.key === "Enter" && !e.shiftKey && (!requiresModifier || e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                handleSend((e.ctrlKey || e.metaKey) && !requiresModifier ? running && !defaultSteer : defaultSteer);
              }
            }}
            aria-label="Message"
            placeholder={active && vimMode === "INSERT"
              ? requiresModifier ? "Ctrl+Enter to send" : running ? defaultSteer?"Steer the current run or press Ctrl+Enter to queue":"Queue a message or press Ctrl+Enter to steer" : "Ask anything, or type @ to add a file"
              : "Press i to compose…"}
            className="block w-full min-h-[62px] max-h-[min(32vh,320px)] [field-sizing:content] bg-transparent px-4 pt-3 pb-2 text-[15px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none resize-none"
          />
          {attachments.some(a=>a.mimeType.startsWith("audio/")) && <div className="flex flex-wrap gap-2 px-4 pb-2">
            {attachments.filter(a=>a.mimeType.startsWith("audio/")).map(a=><AudioNote key={a.id} file={a} remove={()=>setAttachments(prev=>prev.filter(x=>x.id!==a.id))}/>)}
          </div>}
          <div className="vi-compose-actions">
            <button title="Attach images" className="vi-tool" onClick={() => picker.current?.click()}>
              <Paperclip size={16} />
            </button>
            <button className="vi-tool vi-model"
              title={`Model and options (Space m) · ${thread.modelSelection?.model || "Default"}`}
              onClick={() => workspaceStore.setActiveModal("models")}>
              <Sparkles className="shrink-0" size={14} />
              <span className="truncate">{thread.modelSelection?.model ?? "Default"}</span>
              {typeof effort === "string" && <span className="text-[var(--text-muted)]">{effort}</span>}
              <ChevronDown className="shrink-0" size={12} />
            </button>
            <PermissionMenu modes={available} current={currentMode} threadId={thread.id}/>
            <button className="vi-tool" title="Toggle plan mode (Space p)"
              aria-pressed={thread.interactionMode === "plan"}
              onClick={() => void workspaceStore.updateThread(thread.id, {
                type: "interactionMode", mode: thread.interactionMode === "plan" ? "default" : "plan",
              })}>
              <ClipboardList size={14} /> Plan
            </button>
            <div className="ml-auto flex items-center gap-1.5">
              {running && (
                <button
                  className="vi-tool disabled:opacity-50"
                  title={defaultSteer?"Queue message":"Steer current run"}
                  disabled={!canSend}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => handleSend(!defaultSteer)}
                >
                  {defaultSteer?"Queue":"Steer"}
                </button>
              )}
              {(running || execution.interruptibleRun !== null || execution.pendingStopRequest) && (
                <button
                  type="button"
                  disabled={execution.pendingStopRequest}
                  onClick={() => void workspaceStore.stopThread(thread.id)}
                  title="Stop run (S)" className="inline-flex items-center gap-1 px-2 h-8 rounded-lg bg-[var(--red-soft)] text-[var(--red)] hover:opacity-90 cursor-pointer"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  {execution.pendingStopRequest ? "Stopping…" : "Stop"}
                </button>
              )}
              <button
                type="button"
                title={
                  voiceState === "recording"
                    ? "Stop recording (Alt+v) · Esc discards"
                    : voiceState === "transcribing"
                      ? "Transcribing..."
                      : rawEnabled ? "Record voice note (Alt+v)" : "Voice dictation (Alt+v)"
                }
                disabled={voiceState === "transcribing" || voiceState==="starting"}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void toggleVoiceDictation()}
                className={`inline-flex items-center gap-1 px-2 h-8 rounded-lg border transition-colors cursor-pointer ${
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
                    <Square size={10} fill="currentColor"/>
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
                className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg bg-[var(--accent)] text-[var(--bg-status)] font-semibold disabled:text-[var(--text-muted)] disabled:bg-[var(--bg-hover)] hover:opacity-90 cursor-pointer"
              >
                <Send className="w-3 h-3" />
                {sending ? "Sending…" : running ? defaultSteer ? "Steer" : "Queue" : "Send"}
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
            {qm.attachments.map((a, index) => a.mimeType?.startsWith("audio/") ? <AudioNote key={a.id ?? index} file={a}/> : (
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
