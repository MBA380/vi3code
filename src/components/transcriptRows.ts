import type { CheckpointTurnItem, TurnItem } from "../protocol/types";
import {
  extractHtmlRenderRef,
  extractMcpAppRef,
  extractToolOutputImages,
} from "./htmlRenderRef";

interface LivePreview {
  readonly kind: "reasoning" | "thinking" | "command" | "tool";
  readonly text: string;
}

export interface ActiveRunContext {
  readonly running: boolean;
  readonly waiting?: boolean;
  readonly startedAt?: string | null;
}

export interface WorkGroup {
  readonly id: string;
  readonly items: ReadonlyArray<TurnItem>;
  readonly verb: "Worked" | "Thought" | "Continued" | "Working" | "Thinking";
  readonly durationSec: number | null;
  readonly label: string;
  readonly timeLabel: string | null;
  readonly livePreviews: ReadonlyArray<LivePreview>;
  readonly isRunning: boolean;
  readonly liveStartedAtMs?: number | null;
}

export type TranscriptRow =
  | {
      readonly kind: "workgroup";
      readonly id: string;
      readonly group: WorkGroup;
      readonly expanded: boolean;
    }
  | {
      readonly kind: "item";
      readonly id: string;
      readonly item: TurnItem;
      readonly nested: boolean;
      readonly parentGroupId?: string;
      readonly checkpoint?: CheckpointTurnItem;
    };

const INTERACTIVE_REQUEST_KINDS = new Set<TurnItem["type"]>([
  "approval_request",
  "user_input_request",
  "feedback_request",
  "secret_request",
  "link_request",
  "handoff_request",
]);

export function isSecretRequestPending(
  item: Pick<Extract<TurnItem, { type: "secret_request" }>, "status" | "secretStatus">,
): boolean {
  return (
    item.status === "waiting" ||
    item.status === "running" ||
    item.secretStatus === "pending" ||
    item.secretStatus === "waiting"
  );
}

function isPendingInteractive(item: TurnItem): boolean {
  if (item.type === "secret_request") {
    return isSecretRequestPending(item);
  }
  return item.status === "waiting" || item.status === "running";
}

function isVisualDynamicTool(item: Extract<TurnItem, { type: "dynamic_tool" }>): boolean {
  if (extractHtmlRenderRef(item)) return true;
  if (extractMcpAppRef(item)) return true;
  if (item.viewedImagePath) return true;
  if (extractToolOutputImages(item).length > 0) return true;
  return false;
}

/**
 * Determines whether a TurnItem belongs inside T3 Code's collapsible
 * "Worked for Xs >" work-log group rather than standing alone in the transcript.
 */
export function isWorkLogItem(item: TurnItem, pendingRequestIds?: ReadonlySet<string>): boolean {
  switch (item.type) {
    case "user_message":
    case "assistant_message":
    case "proposed_plan":
    case "error":
      return false;
    case "approval_request":
    case "user_input_request":
      return pendingRequestIds ? !pendingRequestIds.has(item.requestId) : !isPendingInteractive(item);
    case "feedback_request":
    case "secret_request":
    case "link_request":
    case "handoff_request":
      return !isPendingInteractive(item);
    case "dynamic_tool":
      return !isVisualDynamicTool(item);
    case "reasoning":
    case "command_execution":
    case "file_change":
    case "file_search":
    case "web_search":
    case "todo_list":
    case "checkpoint":
    case "subagent":
    case "compaction":
    case "system_notice":
    case "run_interrupt_request":
    case "run_interrupt_result":
    case "notification":
    case "unknown":
      return true;
  }
}

function parseTimestamp(value?: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function formatWorkDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${Math.max(1, s)}s`;
  const mins = Math.floor(s / 60);
  const remSec = s % 60;
  if (mins < 60) {
    return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
  }
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`;
}

function localDayInfo(date: Date): { year: number; dayIndex: number } {
  const year = date.getFullYear();
  return {
    year,
    dayIndex: Date.UTC(year, date.getMonth(), date.getDate()) / 86_400_000,
  };
}

const timeFormatCache = new Map<string, Intl.DateTimeFormat>();
let dateSameYearFormatter: Intl.DateTimeFormat | undefined;
let dateOtherYearFormatter: Intl.DateTimeFormat | undefined;

function getTimeFormatter(format: "locale" | "12-hour" | "24-hour"): Intl.DateTimeFormat {
  let formatter = timeFormatCache.get(format);
  if (!formatter) {
    const hour12 = format === "12-hour" ? true : format === "24-hour" ? false : undefined;
    formatter = new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
      ...(hour12 !== undefined ? { hour12 } : {}),
    });
    timeFormatCache.set(format, formatter);
  }
  return formatter;
}

function getDateFormatter(sameYear: boolean): Intl.DateTimeFormat {
  if (sameYear) {
    return (dateSameYearFormatter ??= new Intl.DateTimeFormat(undefined, {
      month: "numeric",
      day: "numeric",
    }));
  }
  return (dateOtherYearFormatter ??= new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }));
}

/**
 * Formats a message/workgroup timestamp matching normal T3 Code:
 * - Same day: `4:22 PM`
 * - Yesterday: `yesterday at 4:22 PM`
 * - Earlier this year: `12/13 10:35 PM`
 * - Earlier year: `12/13/2025 10:35 PM`
 */
export function formatMessageTimestamp(
  value: number | string | null | undefined,
  nowMs: number = Date.now(),
  format: "locale" | "12-hour" | "24-hour" = "locale",
): string | null {
  const ms = typeof value === "number" ? value : value ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms)) return null;
  try {
    const date = new Date(ms);
    const now = new Date(nowMs);
    const timeStr = getTimeFormatter(format).format(date);
    const nowDay = localDayInfo(now);
    const targetDay = localDayInfo(date);
    const diff = nowDay.dayIndex - targetDay.dayIndex;
    if (diff <= 0) return timeStr;
    if (diff === 1) return `yesterday at ${timeStr}`;
    const dateStr = getDateFormatter(targetDay.year === nowDay.year).format(date);
    return `${dateStr} ${timeStr}`;
  } catch {
    return null;
  }
}

function cleanReasoningPreview(item: Extract<TurnItem, { type: "reasoning" }>): string {
  if (item.title?.trim()) return item.title.trim().replace(/\s+/g, " ").slice(0, 120);
  const text = (item.text || "").trim();
  if (!text) return "";
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > 1 && (/^(#{1,6}\s|\*\*)/.test(lines[0]!) || lines[0]!.length >= 24)) {
    return lines[0]!.replace(/^#+\s*/, "").replace(/\*\*/g, "").trim().slice(0, 120);
  }
  return text.replace(/\s+/g, " ").replace(/\*\*/g, "").slice(0, 120);
}

function livePreviews(items: ReadonlyArray<TurnItem>, forceThinkingTail = false): LivePreview[] {
  const reasoningLines: string[] = [];
  let activity: LivePreview | undefined;
  const compact = (text: string) => text.trim().replace(/\s+/g, " ");

  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.type === "reasoning" && reasoningLines.length < 2) {
      const text = cleanReasoningPreview(item);
      if (text && !reasoningLines.includes(text)) {
        reasoningLines.unshift(text);
      }
    }
    if (!activity && item.status === "running") {
      switch (item.type) {
        case "command_execution":
          activity = { kind: "command", text: `Running ${compact(item.input ?? "").slice(0, 80)}` };
          break;
        case "dynamic_tool":
          activity = { kind: "tool", text: compact(item.title || `Running ${item.toolName || "tool"}`).slice(0, 110) };
          break;
        case "file_change":
          activity = { kind: "tool", text: compact(item.title || `Editing ${item.fileName}`).slice(0, 110) };
          break;
        case "file_search":
          activity = { kind: "tool", text: compact(item.title || `Searching files ${item.pattern ?? ""}`).slice(0, 110) };
          break;
        case "web_search":
          activity = { kind: "tool", text: compact(item.title || `Searching web ${item.patterns?.join(", ") ?? ""}`).slice(0, 110) };
          break;
        case "subagent":
          activity = { kind: "tool", text: compact(item.title || `Subagent working ${item.prompt ?? ""}`).slice(0, 110) };
          break;
      }
    }
  }

  const lines: LivePreview[] = reasoningLines.map((text) => ({ kind: "reasoning", text }));
  if (activity) {
    lines.push(activity);
  } else if (
    forceThinkingTail ||
    lines.length === 0 ||
    items.some((it) => it.type === "reasoning" && (it.status === "running" || it.streaming))
  ) {
    lines.push({ kind: "thinking", text: "Thinking" });
  }
  return lines;
}

function buildWorkGroup(
  groupItems: ReadonlyArray<TurnItem>,
  precedingStandalone: TurnItem | null,
  followingStandalone: TurnItem | null,
  nowMs: number,
  expanded: boolean,
  timestampFormat: "locale" | "12-hour" | "24-hour" = "locale",
  activeRun?: ActiveRunContext,
): WorkGroup {
  const id = groupItems.length > 0 ? `workgroup:${groupItems[0]!.id}` : "workgroup:live-active-run";
  const hasRunningItem = groupItems.some(
    (item) =>
      // Grouped requests have resolved even if their item status is stale.
      (item.status === "running" && !INTERACTIVE_REQUEST_KINDS.has(item.type)) ||
      ("streaming" in item && Boolean(item.streaming)),
  );
  const isLiveTail = Boolean(activeRun?.running && !activeRun.waiting && followingStandalone === null);
  const isRunning = hasRunningItem || isLiveTail;
  const onlyReasoning = groupItems.length > 0 && groupItems.every((item) => item.type === "reasoning");
  const isContinuation =
    precedingStandalone !== null && precedingStandalone.type !== "user_message";

  let startMs: number | null = isLiveTail ? parseTimestamp(activeRun?.startedAt) : null;
  let endMs: number | null = null;

  for (const item of groupItems) {
    const s = parseTimestamp(item.startedAt) ?? parseTimestamp(item.updatedAt);
    const e = parseTimestamp(item.completedAt) ?? parseTimestamp(item.updatedAt);
    if (s !== null && (startMs === null || s < startMs)) startMs = s;
    if (e !== null && (endMs === null || e > endMs)) endMs = e;
  }

  // If items lack startedAt/completedAt spread, anchor start to the preceding
  // user message or end to the immediately following assistant response when plausible.
  const prevMs =
    precedingStandalone?.type === "user_message"
      ? parseTimestamp(precedingStandalone.createdAt ?? precedingStandalone.startedAt ?? precedingStandalone.updatedAt)
      : null;
  const nextMs =
    followingStandalone?.type === "assistant_message"
      ? parseTimestamp(followingStandalone.startedAt) ??
        parseTimestamp(followingStandalone.updatedAt)
      : null;

  if (isRunning) {
    if (startMs === null && prevMs !== null) startMs = prevMs;
    endMs = Math.max(endMs ?? nowMs, nowMs);
  } else {
    if (startMs !== null && endMs !== null && endMs - startMs < 1000) {
      if (nextMs !== null && nextMs > startMs && nextMs - startMs < 3600_000) {
        endMs = nextMs;
      } else if (prevMs !== null && endMs > prevMs && endMs - prevMs < 3600_000) {
        startMs = prevMs;
      }
    }
  }

  const rawDurationSec =
    startMs !== null && endMs !== null && endMs >= startMs
      ? Math.round((endMs - startMs) / 1000)
      : null;

  const durationSec =
    rawDurationSec !== null && rawDurationSec > 0 ? rawDurationSec : null;

  let verb: WorkGroup["verb"];
  if (isRunning) {
    verb = "Working";
  } else if (onlyReasoning) {
    verb = "Thought";
  } else if (isContinuation) {
    verb = "Continued";
  } else {
    verb = "Worked";
  }

  const label = isRunning
    ? durationSec !== null
      ? `${verb} for ${formatWorkDuration(durationSec)}`
      : `${verb}…`
    : durationSec !== null
      ? `${verb} for ${formatWorkDuration(durationSec)}`
      : `${verb} · ${groupItems.length} ${groupItems.length === 1 ? "step" : "steps"}`;

  const displayTimeMs = isRunning
    ? null
    : parseTimestamp(followingStandalone?.updatedAt) ?? endMs ?? startMs;

  return {
    id,
    items: groupItems,
    verb,
    durationSec,
    label,
    timeLabel: formatMessageTimestamp(displayTimeMs, nowMs, timestampFormat),
    isRunning,
    livePreviews: isRunning && !expanded ? livePreviews(groupItems, isLiveTail) : [],
    ...(isRunning ? { liveStartedAtMs: startMs } : {}),
  };
}

/**
 * Builds the flat list of visible transcript rows used by both ThreadPane rendering
 * and App.tsx Vim navigation (j/k, Enter/za/zo/zc, zR/zM, ]m/]t/]e, yy).
 */
export function buildTranscriptRows(
  items: ReadonlyArray<TurnItem>,
  expandedItems: Readonly<Record<string, boolean>>,
  nowMs: number = Date.now(),
  pendingRequestIds?: ReadonlySet<string>,
  timestampFormat: "locale" | "12-hour" | "24-hour" = "locale",
  activeRun?: ActiveRunContext,
): ReadonlyArray<TranscriptRow> {
  const rows: TranscriptRow[] = [];
  let i = 0;
  let lastStandalone: TurnItem | null = null;

  while (i < items.length) {
    const item = items[i]!;
    // Pending questions have a single interactive home in the composer.
    if (item.type === "user_input_request" && pendingRequestIds?.has(item.requestId)) {
      i += 1;
      continue;
    }
    if (!isWorkLogItem(item, pendingRequestIds)) {
      rows.push({ kind: "item", id: item.id, item, nested: false });
      lastStandalone = item;
      i += 1;
      continue;
    }

    const groupItems: TurnItem[] = [item];
    i += 1;
    while (i < items.length && isWorkLogItem(items[i]!, pendingRequestIds)) {
      groupItems.push(items[i]!);
      i += 1;
    }

    // Trailing/standalone checkpoint-only runs are turn metadata (not a "Continued · 1 step" workgroup).
    // Attach the latest checkpoint to the preceding rollback-capable row so rollback remains available,
    // or emit a standalone checkpoint row when no preceding row can host it.
    if (groupItems.every((it): it is CheckpointTurnItem => it.type === "checkpoint")) {
      const latestCp = groupItems[groupItems.length - 1]!;
      const prevRow = rows[rows.length - 1];
      if (
        prevRow &&
        prevRow.kind === "item" &&
        (prevRow.item.type === "assistant_message" ||
          prevRow.item.type === "proposed_plan" ||
          prevRow.item.type === "error")
      ) {
        rows[rows.length - 1] = { ...prevRow, checkpoint: latestCp };
      } else {
        rows.push({ kind: "item", id: latestCp.id, item: latestCp, nested: false });
      }
      continue;
    }

    const nextStandalone = i < items.length ? items[i]! : null;
    const expanded = Boolean(expandedItems[`workgroup:${item.id}`]);
    const group = buildWorkGroup(
      groupItems,
      lastStandalone,
      nextStandalone,
      nowMs,
      expanded,
      timestampFormat,
      activeRun,
    );

    rows.push({ kind: "workgroup", id: group.id, group, expanded });
    if (expanded) {
      for (const child of group.items) {
        rows.push({
          kind: "item",
          id: child.id,
          item: child,
          nested: true,
          parentGroupId: group.id,
        });
      }
    }
  }

  // If the thread has an active running turn and there is no live tail workgroup yet
  // (nor an actively streaming assistant reply/plan at the end), render T3 Code's
  // live "Working for Xs / Thinking" indicator at the bottom of the transcript.
  if (activeRun?.running && !activeRun.waiting) {
    const tail = rows[rows.length - 1];
    const hasLiveTailWorkgroup =
      tail?.kind === "workgroup" && tail.group.isRunning;
    const hasExpandedLiveWorkgroup =
      tail?.kind === "item" && tail.nested && Boolean(tail.parentGroupId) &&
      rows.some((r) => r.kind === "workgroup" && r.id === tail.parentGroupId && r.group.isRunning);
    const hasStreamingReply =
      tail?.kind === "item" &&
      !tail.nested &&
      ((tail.item.type === "assistant_message" && Boolean(tail.item.streaming) && Boolean((tail.item.text ?? "").trim())) ||
        (tail.item.type === "proposed_plan" && Boolean(tail.item.streaming) && Boolean((tail.item.markdown ?? "").trim())));

    if (!hasLiveTailWorkgroup && !hasExpandedLiveWorkgroup && !hasStreamingReply) {
      const group = buildWorkGroup(
        [],
        lastStandalone,
        null,
        nowMs,
        false,
        timestampFormat,
        activeRun,
      );
      rows.push({ kind: "workgroup", id: group.id, group, expanded: false });
    }
  }

  return rows;
}

/** Collects every foldable key (both workgroup headers and individual turn items) for zR / zM. */
export function collectFoldableIds(
  items: ReadonlyArray<TurnItem>,
  pendingRequestIds?: ReadonlySet<string>,
): ReadonlyArray<string> {
  const ids: string[] = [];
  let i = 0;
  let lastStandaloneType: TurnItem["type"] | null = null;
  while (i < items.length) {
    const item = items[i]!;
    if (item.type === "user_input_request" && pendingRequestIds?.has(item.requestId)) {
      i += 1;
      continue;
    }
    if (!isWorkLogItem(item, pendingRequestIds)) {
      ids.push(item.id);
      lastStandaloneType = item.type;
      i += 1;
      continue;
    }
    const groupItems: TurnItem[] = [item];
    i += 1;
    while (i < items.length && isWorkLogItem(items[i]!, pendingRequestIds)) {
      groupItems.push(items[i]!);
      i += 1;
    }
    if (groupItems.every((it) => it.type === "checkpoint")) {
      if (
        lastStandaloneType !== "assistant_message" &&
        lastStandaloneType !== "proposed_plan" &&
        lastStandaloneType !== "error"
      ) {
        ids.push(groupItems[groupItems.length - 1]!.id);
        lastStandaloneType = "checkpoint";
      }
      continue;
    }
    ids.push(`workgroup:${groupItems[0]!.id}`);
    for (const child of groupItems) {
      ids.push(child.id);
    }
    lastStandaloneType = null;
  }
  return ids;
}

export function summarizeWorkGroupForYank(group: WorkGroup): string {
  const lines = [group.label];
  for (const item of group.items) {
    if (item.type === "command_execution") {
      lines.push(`$ ${item.input}${item.exitCode !== undefined ? ` (exit ${item.exitCode})` : ""}`);
      if (item.output) lines.push(item.output);
    } else if (item.type === "reasoning") {
      lines.push(`[Reasoning] ${item.text}`);
    } else if (item.type === "file_change") {
      lines.push(`[File ${item.operation ?? "edit"}] ${item.fileName}`);
      if (item.diffStr) lines.push(item.diffStr);
    } else if (item.type === "subagent") {
      lines.push(`[Subagent] ${item.prompt ?? ""}\n${item.result ?? ""}`.trim());
    } else {
      lines.push(`[${item.type}] ${item.title ?? item.id}`);
    }
  }
  return lines.join("\n\n");
}
