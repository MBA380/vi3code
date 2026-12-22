import type { SidebarRow } from "../components/Sidebar";
import type { TranscriptRow } from "../components/transcriptRows";
import type { VimAction } from "./types";

export function inputDirection(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">) {
  if (e.metaKey || e.altKey || e.shiftKey) return 0;
  if (e.ctrlKey) {
    if (e.key === "j" || e.key === "n") return 1;
    if (e.key === "k" || e.key === "p") return -1;
  }
  return e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
}

type Jump = Extract<VimAction, { type: "cursor.jumpSection" }>;

export function sidebarKey(row: SidebarRow): string {
  switch (row.kind) {
    case "thread": return "thread:" + row.thread.id;
    case "shelf": return "shelf:" + row.shelf;
    case "project": return "project:" + row.project.id;
    case "group": return "group:" + row.groupKey;
  }
}

// Use the displayed hierarchy. A repository can contain several checkout IDs.
export function parentIndex(rows: readonly SidebarRow[], index: number): number {
  const row = rows[index];
  if (!row || row.kind === "project" || row.kind === "shelf") return -1;
  for (let i = index - 1; i >= 0; i--) {
    const header = rows[i];
    if (header.kind === "project") return row.kind === "thread" && row.project ? i : -1;
    if (header.kind === "shelf") return header.shelf === row.section ? i : -1;
    if (header.kind === "group" && row.kind === "thread" &&
        row.group?.id === header.group.id && row.section === header.section) return i;
  }
  return -1;
}

export function nextMatch(indices: readonly number[], current: number, direction: 1 | -1, count = 1) {
  if (!indices.length) return -1;
  const first = direction === 1
    ? indices.findIndex(i => i > current)
    : indices.findLastIndex(i => i < current);
  const start = first < 0 ? (direction === 1 ? 0 : indices.length - 1) : first;
  const offset = (count - 1) % indices.length;
  return indices[(start + direction * offset + indices.length) % indices.length];
}

export function transcriptJump(
  rows: readonly TranscriptRow[], queued: number, current: number, action: Jump,
) {
  const indices: number[] = [];
  if (action.kind === "queue") {
    for (let i = 0; i < queued; i++) indices.push(rows.length + i);
  } else {
    rows.forEach((row, i) => {
      const type = row.kind === "item" ? row.item.type : "";
      switch (action.kind) {
        case "prompt":
          if (type === "user_message") indices.push(i);
          break;
        case "message":
          if (type === "user_message" || type === "assistant_message") indices.push(i);
          break;
        case "tool":
          if (row.kind === "workgroup" || ["dynamic_tool", "command_execution", "file_change"].includes(type)) indices.push(i);
          break;
        case "error":
          if (["error", "approval_request", "user_input_request", "secret_request"].includes(type)) indices.push(i);
          break;
        case "hunk":
          if (type === "file_change" || (row.kind === "workgroup" && !row.expanded &&
              row.group.items.some(item => item.type === "file_change"))) indices.push(i);
          break;
      }
    });
  }
  return nextMatch(indices, current, action.direction, action.count);
}

type Position = "start" | "center" | "end";

export function rowElement(el: HTMLElement, index: number) {
  const attr = el.dataset.scrollPane === "sidebar" ? "data-sidebar-idx" : "data-nav-row";
  return el.querySelector<HTMLElement>(`[${attr}="${index}"]`);
}

// Binary search outer row boxes. Measuring the contents of every message would
// force layout for offscreen content-visibility:auto cards on each motion.
export function viewportRow(el: HTMLElement, length: number, position: Position) {
  const view = el.getBoundingClientRect();
  const y = position === "start" ? view.top + 1 : position === "end" ? view.bottom - 1 : view.top + view.height / 2;
  let lo = 0;
  let hi = length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const box = rowElement(el, mid)?.getBoundingClientRect();
    if (!box) return -1;
    if (box.bottom <= y) lo = mid + 1;
    else if (box.top >= y) hi = mid - 1;
    else return mid;
  }
  return Math.max(0, Math.min(length - 1, position === "end" ? hi : lo));
}

export function moveRow(el: HTMLElement | null, length: number, current: number, delta: number) {
  const clamp = (n: number) => Math.max(0, Math.min(length - 1, n));
  if (el && length) {
    const box = rowElement(el, current)?.getBoundingClientRect();
    const view = el.getBoundingClientRect();
    if (box && (box.bottom <= view.top || box.top >= view.bottom)) {
      const edge = viewportRow(el, length, delta > 0 ? "start" : "end");
      if (edge >= 0) return clamp(edge + delta - Math.sign(delta));
    }
  }
  return clamp(current + delta);
}

// Git's patch order can differ from the file summary. Share this index between
// file jumps, hunk motions and the rendered headers, including capped diffs.
export function indexDiff(lines: readonly string[], files: readonly { path: string }[]) {
  const bySuffix = new Map(files.map((file, index) => [" b/" + file.path, index]));
  const headers = new Map<number, number>();
  const fileStarts = new Map<number, number>();
  const hunks: number[] = [];
  const hunkFiles = new Map<number, number>();
  let file = 0;
  lines.forEach((line, i) => {
    if (line.startsWith("diff --git")) {
      const start = line.indexOf(" b/");
      file = start < 0 ? headers.size :
        bySuffix.get(line.slice(start)) ?? bySuffix.get(line.slice(line.lastIndexOf(" b/"))) ?? headers.size;
      headers.set(i, file);
      fileStarts.set(file, i);
    } else if (line.startsWith("@@")) {
      hunks.push(i);
      hunkFiles.set(i, file);
    }
  });
  return { headers, fileStarts, hunks, hunkFiles };
}
