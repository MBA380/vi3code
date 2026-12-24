import { useCallback, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import type { ChatAttachmentInput, RuntimeRequestRecord } from "../protocol/types";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "../upstream/pendingUserInput";
import type { PendingUserInputView } from "./store";

export interface ComposerDraft {
  draft: string;
  attachments: ChatAttachmentInput[];
  sending: boolean;
}
export const emptyDraft: ComposerDraft = { draft: "", attachments: [], sending: false };
const drafts = new Map<string, ComposerDraft>();
const listeners = new Set<() => void>();
function subscribeDrafts(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function readThreadDraft(key: string) {
  return drafts.get(key) ?? emptyDraft;
}
export function saveThreadDraft(key: string, value: ComposerDraft) {
  if (value.draft || value.attachments.length || value.sending) drafts.set(key, value);
  else drafts.delete(key);
  listeners.forEach((notify) => notify());
}

export function clearThreadDraftState(keyPrefixOrThreadId?: string): void {
  let changed = false;
  if (keyPrefixOrThreadId === undefined) {
    if (drafts.size > 0) {
      drafts.clear();
      changed = true;
    }
    if (sessions.size > 0) {
      sessions.clear();
      changed = true;
    }
  } else {
    const matches = (k: string) =>
      k === keyPrefixOrThreadId ||
      k.startsWith(keyPrefixOrThreadId + "::") ||
      k.endsWith("::" + keyPrefixOrThreadId);
    for (const k of [...drafts.keys()]) {
      if (matches(k)) {
        drafts.delete(k);
        changed = true;
      }
    }
    for (const k of [...sessions.keys()]) {
      if (matches(k)) {
        sessions.delete(k);
        changed = true;
      }
    }
  }
  if (changed) listeners.forEach((notify) => notify());
}

type Answer = PendingUserInputDraftAnswer & { attachments?: ChatAttachmentInput[] };
interface Session {
  index: number;
  answers: Record<string, Answer>;
  sending: boolean;
}
const initial: Session = { index: 0, answers: Object.create(null), sending: false };
const sessions = new Map<string, Map<string, Session>>();
function update(key: string, id: string, value: Session) {
  const byRequest = sessions.get(key) ?? new Map<string, Session>();
  byRequest.set(id, value);
  sessions.set(key, byRequest);
  listeners.forEach((notify) => notify());
}

function restore(key: string, answer: Answer) {
  const text = answer.customAnswer?.trim();
  if (!text && !answer.attachments?.length) return;
  const thread = readThreadDraft(key);
  saveThreadDraft(key, {
    ...thread,
    draft: [thread.draft, text].filter(Boolean).join("\n\n"),
    attachments: [...thread.attachments, ...(answer.attachments ?? [])],
  });
}

// A temporarily absent projection during reconnection doesn't mean a question was resolved.
export function reconcileQuestions(key: string, requests: readonly RuntimeRequestRecord[] | undefined) {
  const saved = sessions.get(key);
  if (!saved || !requests) return;
  for (const [id, session] of saved) {
    const status = requests.find((r) => r.id === id)?.status;
    if (status === "pending") continue;
    saved.delete(id);
    if (status === "cancelled" || status === "expired") {
      for (const a of Object.values(session.answers)) restore(key, a);
    }
  }
  if (!saved.size) sessions.delete(key);
}

export function questionFlow(key: string, prompt: PendingUserInputView) {
  const id = prompt.requestId;
  const read = () => sessions.get(key)?.get(id) ?? initial;
  const session = read();
  const questions = prompt.questions.map((q) => ({
    ...q,
    options: Array.isArray(q.options) ? q.options : [],
    multiSelect: q.multiSelect ?? q.isMultiSelect ?? false,
  }));
  if (questions.length === 0) return null;
  const index = Math.max(0, Math.min(session.index, questions.length - 1));
  const question = questions[index]!;
  const drafts = Object.fromEntries(
    questions.map((q) => {
      const answer: Answer = Object.hasOwn(session.answers, q.id)
        ? session.answers[q.id]
        : { customAnswer: q.allowCustomAnswer === false ? undefined : q.initialAnswer };
      return [
        q.id,
        {
          ...answer,
          attachmentCount: answer.attachments?.length ?? 0,
          attachmentsBlocked: answer.attachments?.some((a) => !a.dataUrl),
        },
      ];
    }),
  );
  const current = drafts[question.id]!;
  const answers = buildPendingUserInputAnswers(questions, drafts);
  const last = index === questions.length - 1;
  const files = Object.fromEntries(
    Object.entries(drafts).flatMap(([k, a]) => (a.attachments?.length ? [[k, a.attachments]] : [])),
  );
  function edit(value: Answer) {
    const latest = read();
    if (latest.sending) return;
    update(key, id, {
      ...latest,
      answers: Object.assign(Object.create(null), latest.answers, { [question.id]: value }),
    });
  }
  return {
    id,
    question,
    index,
    last,
    answers,
    files,
    selected: current.selectedOptionValues ?? [],
    disabled: session.sending || prompt.responseCapability === "not_resumable",
    canAdvance: last ? answers !== null : buildPendingUserInputAnswers([question], drafts) !== null,
    getDraft(): ComposerDraft {
      const latest = read();
      const a = Object.hasOwn(latest.answers, question.id) ? latest.answers[question.id] : current;
      return { draft: a.customAnswer ?? "", attachments: a.attachments ?? [], sending: latest.sending };
    },
    write(value: ComposerDraft) {
      const stored = read().answers;
      const base = Object.hasOwn(stored, question.id) ? stored[question.id] : current;
      const next =
        value.draft === (base.customAnswer ?? "")
          ? base
          : setPendingUserInputCustomAnswer(question, base, value.draft);
      edit({ ...next, attachments: value.attachments });
    },
    select(value: string) {
      const latest = read();
      if (latest.sending) return false;
      const base = Object.hasOwn(latest.answers, question.id) ? latest.answers[question.id] : current;
      const next = togglePendingUserInputOptionSelection(question, base, value);
      if (next === base) return false;
      // As in T3, preserve composition when a choice replaces a typed answer.
      restore(key, base);
      edit(next);
      return true;
    },
    move(delta: -1 | 1) {
      const next = index + delta;
      if (next >= 0 && next < questions.length && !read().sending)
        update(key, id, { ...read(), index: next });
    },
    begin() {
      if (read() !== session || session.sending || prompt.responseCapability === "not_resumable")
        return false;
      update(key, id, { ...session, sending: true });
      return true;
    },
    retry() {
      if (read().sending) update(key, id, { ...read(), sending: false });
    },
  };
}

export function useComposerDraft(
  key: string,
  prompt: PendingUserInputView | undefined,
  requests: readonly RuntimeRequestRecord[] | undefined,
) {
  useLayoutEffect(() => reconcileQuestions(key, requests), [key, requests]);
  const id = prompt?.requestId;
  const session = useSyncExternalStore(subscribeDrafts, () =>
    id ? (sessions.get(key)?.get(id) ?? initial) : readThreadDraft(key),
  );
  const flow = useMemo(
    () => (prompt ? questionFlow(key, prompt) : null),
    [key, prompt, session],
  );
  const readDraft = useCallback(() => (flow ? flow.getDraft() : readThreadDraft(key)), [flow, key]);
  const saveDraft = useCallback(
    (value: ComposerDraft) => (flow ? flow.write(value) : saveThreadDraft(key, value)),
    [flow, key],
  );
  return { flow, readDraft, saveDraft };
}
