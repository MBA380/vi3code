import type { CheckpointTurnItem, TurnItem } from "../protocol/types";
import {
  extractHtmlRenderRef,
  extractMcpAppRef,
  extractToolOutputImages,
} from "./HtmlRenderCard";

interface LivePreview {
  readonly kind: "reasoning" | "command" | "tool";
  readonly text: string;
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

function isPendingInteractive(item: TurnItem): boolean {
  if (item.type === "secret_request") {
    return (
      item.status === "waiting" ||
      item.status === "running" ||
      item.secretStatus === "pending" ||
      item.secretStatus === "waiting"
    );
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
    const hour12 = format === "12-hour" ? true : format === "24-hour" ? false : undefined;
    const timeStr = date.toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
      ...(hour12 !== undefined ? { hour12 } : {}),
    });
    const nowDay = localDayInfo(now);
    const targetDay = localDayInfo(date);
    const diff = nowDay.dayIndex - targetDay.dayIndex;
    if (diff <= 0) return timeStr;
    if (diff === 1) return `yesterday at ${timeStr}`;
    const dateStr =
      targetDay.year === nowDay.year
        ? date.toLocaleDateString([], { month: "numeric", day: "numeric" })
        : date.toLocaleDateString([], { year: "numeric", month: "numeric", day: "numeric" });
    return `${dateStr} ${timeStr}`;
  } catch {
    return null;
  }
}

function livePreviews(items: ReadonlyArray<TurnItem>): LivePreview[] {
  let reasoning: LivePreview | undefined;
  let activity: LivePreview | undefined;
  const compact = (text: string) => text.trim().replace(/\s+/g, " ");
  for (let i = items.length - 1; i >= 0 && !(reasoning && activity); i--) {
    const item = items[i]!;
    if (!reasoning && item.type === "reasoning") {
      const text = compact(item.title?.trim() || item.text).slice(0, 110);
      if (text) reasoning = { kind: "reasoning", text };
    }
    if (activity || item.status !== "running") continue;
    let summary: string;
    switch (item.type) {
      case "command_execution":
        activity = { kind: "command", text: `Running ${compact(item.input).slice(0, 80)}` };
        continue;
      case "dynamic_tool": summary = `Running ${item.toolName || "tool"}`; break;
      case "file_change": summary = `Editing ${item.fileName}`; break;
      case "file_search": summary = `Searching files ${item.pattern ?? ""}`; break;
      case "web_search": summary = `Searching web ${item.patterns?.join(", ") ?? ""}`; break;
      case "subagent": summary = `Subagent working ${item.prompt ?? ""}`; break;
      default: continue;
    }
    activity = { kind: "tool", text: compact(item.title || summary).slice(0, 110) };
  }
  return [reasoning, activity].filter((line): line is LivePreview => !!line);
}

function buildWorkGroup(
  groupItems: ReadonlyArray<TurnItem>,
  precedingStandalone: TurnItem | null,
  followingStandalone: TurnItem | null,
  nowMs: number,
  expanded: boolean,
  timestampFormat: "locale" | "12-hour" | "24-hour" = "locale",
): WorkGroup {
  const id = `workgroup:${groupItems[0]!.id}`;
  const isRunning = groupItems.some(
    (item) =>
      // Grouped requests have resolved even if their item status is stale.
      (item.status === "running" && item.type !== "approval_request" && item.type !== "user_input_request") ||
      ("streaming" in item && Boolean(item.streaming)),
  );
  const onlyReasoning = groupItems.every((item) => item.type === "reasoning");
  const isContinuation =
    precedingStandalone !== null && precedingStandalone.type !== "user_message";

  let startMs: number | null = null;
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
      ? parseTimestamp(precedingStandalone.updatedAt)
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
    verb = onlyReasoning ? "Thinking" : "Working";
  } else if (onlyReasoning) {
    verb = "Thought";
  } else if (isContinuation) {
    verb = "Continued";
  } else {
    verb = "Worked";
  }

  const label = isRunning
    ? durationSec !== null
      ? `${verb} for ${formatWorkDuration(durationSec)}…`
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
    livePreviews: isRunning && !expanded ? livePreviews(groupItems) : [],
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
): ReadonlyArray<TranscriptRow> {
  const rows: TranscriptRow[] = [];
  let i = 0;
  let lastStandalone: TurnItem | null = null;

  while (i < items.length) {
    const item = items[i]!;
    if (!isWorkLogItem(item, pendingRequestIds)) {
      rows.push({ kind: "item", id: item.id, item, nested: false });
      lastStandalone = item;
      i += 1;
      continue;
    }

    const groupItems: TurnItem[] = [];
    while (i < items.length && isWorkLogItem(items[i]!, pendingRequestIds)) {
      groupItems.push(items[i]!);
      i += 1;
    }

    // Trailing/standalone checkpoint-only runs are turn metadata (not a "Continued · 1 step" workgroup).
    // Attach the latest checkpoint to the preceding assistant message so rollback remains available on hover.
    if (groupItems.every((it): it is CheckpointTurnItem => it.type === "checkpoint")) {
      const latestCp = groupItems[groupItems.length - 1]!;
      const prevRow = rows[rows.length - 1];
      if (prevRow && prevRow.kind === "item" && prevRow.item.type === "assistant_message") {
        rows[rows.length - 1] = { ...prevRow, checkpoint: latestCp };
      }
      continue;
    }

    const nextStandalone = i < items.length ? items[i]! : null;
    const expanded = Boolean(expandedItems[`workgroup:${item.id}`]);
    const group = buildWorkGroup(groupItems, lastStandalone, nextStandalone, nowMs, expanded, timestampFormat);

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

  return rows;
}

/** Collects every foldable key (both workgroup headers and individual turn items) for zR / zM. */
export function collectFoldableIds(items: ReadonlyArray<TurnItem>): ReadonlyArray<string> {
  const ids: string[] = [];
  let i = 0;
  while (i < items.length) {
    const item = items[i]!;
    if (!isWorkLogItem(item)) {
      ids.push(item.id);
      i += 1;
      continue;
    }
    const groupItems: TurnItem[] = [];
    while (i < items.length && isWorkLogItem(items[i]!)) {
      groupItems.push(items[i]!);
      i += 1;
    }
    if (groupItems.every((it) => it.type === "checkpoint")) continue;
    ids.push(`workgroup:${groupItems[0]!.id}`);
    for (const child of groupItems) {
      ids.push(child.id);
    }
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
