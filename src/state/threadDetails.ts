import type { DevicePreferences } from "./preferences";

// Visibility IDs and layout IDs are separate in T3's persisted client settings.
export const items = [
  ["environment", "Environment", true, "environment"],
  ["workspace", "Local checkout or worktree", true, "workspace"],
  ["openIn", "Open in editor", true, "openIn"],
  ["scripts", "Project scripts", true, "scripts"],
  ["branch", "Branch and pull request", true, "branch"],
  ["gitActions", "Git actions", false, "git"],
  ["repositories", "Repositories", true, "repositories"],
  ["changes", "Changes", true, "git"],
  ["servers", "Servers", true, "servers"],
  ["automations", "Automations", true, "automations"],
  ["lineage", "Lineage", true, "relationships"],
  ["sideChats", "Side chats", true, "relationships"],
  ["tasks", "Agent tasks", false, "tasks"],
  ["usage", "Usage limits", false, "usage"],
  ["context", "Context window", false, "context"],
  ["machineLoad", "Machine load", false, "machineLoad"],
] as const;
export type Detail = (typeof items)[number][0];
export type Block = (typeof items)[number][3];
const blocks = [...new Set(items.map((item) => item[3]))];
export const resetDetails = {
  threadDetailsItems: {},
  threadDetailsOrder: [],
  threadDetailsUsageEnabled: false,
};

export function visibility(prefs: DevicePreferences) {
  const overrides = prefs.threadDetailsItems ?? {};
  return Object.fromEntries(
    items.map(([id, , fallback]) => {
      const legacy =
        id === "usage" || id === "context"
          ? prefs.threadDetailsUsageEnabled
          : id === "workspace"
            ? overrides.environment
            : id === "repositories"
              ? overrides.gitActions
              : undefined;
      return [id, overrides[id] ?? legacy ?? fallback];
    }),
  ) as Record<Detail, boolean>;
}

export function toggleItem(prefs: DevicePreferences, id: Detail) {
  const overrides = { ...prefs.threadDetailsItems };
  const visible = visibility(prefs);
  // Freeze the sibling first so a toggle only changes its own row.
  if (id === "environment") overrides.workspace ??= visible.workspace;
  if (id === "gitActions") overrides.repositories ??= visible.repositories;
  delete overrides[id];
  if (visibility({ ...prefs, threadDetailsItems: overrides })[id] === visible[id])
    overrides[id] = !visible[id];
  return { threadDetailsItems: overrides };
}

export function blockOrder(saved: string[] = []) {
  const order = [...new Set(saved.filter((id): id is Block => blocks.includes(id as Block)))];
  blocks.forEach((id, i) => {
    if (!order.includes(id)) order.splice(i ? order.indexOf(blocks[i - 1]) + 1 : 0, 0, id);
  });
  return order;
}

export function moveBlock(saved: string[] | undefined, from: Block, to: Block) {
  const order = blockOrder(saved);
  const index = order.indexOf(to);
  order.splice(order.indexOf(from), 1);
  order.splice(index, 0, from);
  const extra = saved?.filter((id) => !blocks.includes(id as Block)) ?? [];
  return { threadDetailsOrder: order.join() === blocks.join() && !extra.length ? [] : [...order, ...extra] };
}

// Adjacent workspace or version-control rows share a divider, even after reordering.
export function sectionGroup(id: Block) {
  if (["environment", "workspace", "openIn", "scripts"].includes(id)) return "workspace";
  if (["branch", "repositories", "git"].includes(id)) return "git";
}
