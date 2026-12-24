export type SidebarRowLine = "top" | "middle" | "bottom";
export type SidebarRowZone = SidebarRowLine | "hidden";

export type SidebarRowItemId =
  | "projectIcon"
  | "projectName"
  | "time"
  | "title"
  | "environment"
  | "branch"
  | "terminals"
  | "subagents"
  | "pullRequest"
  | "issues"
  | "agents";

export type SidebarRowTokenId = SidebarRowItemId | "spacer";

export type SidebarRowTitleForm = "truncate" | "wrap";
export type SidebarRowWidthForm = "wide" | "compact";
export type SidebarRowForm = SidebarRowTitleForm | SidebarRowWidthForm;

export interface SidebarRowLayoutConfig {
  readonly top?: ReadonlyArray<string>;
  readonly middle?: ReadonlyArray<string>;
  readonly bottom?: ReadonlyArray<string>;
  readonly hidden?: ReadonlyArray<string>;
  readonly keep?: ReadonlyArray<string>;
}

export interface SidebarRowLayoutToken {
  readonly id: SidebarRowTokenId;
  readonly form?: SidebarRowForm;
}

export interface NormalizedSidebarRowLayout {
  readonly top: ReadonlyArray<SidebarRowLayoutToken>;
  readonly middle: ReadonlyArray<SidebarRowLayoutToken>;
  readonly bottom: ReadonlyArray<SidebarRowLayoutToken>;
  readonly hidden: ReadonlyArray<SidebarRowLayoutToken>;
  readonly keep: ReadonlyArray<SidebarRowLine>;
}

export interface SidebarRowFormOption {
  readonly value: SidebarRowForm;
  readonly label: string;
}

export interface SidebarRowItemMeta {
  readonly id: SidebarRowItemId;
  readonly label: string;
  readonly canHide: boolean;
  readonly defaultZone: SidebarRowZone;
  readonly defaultForm?: SidebarRowForm;
  readonly forms?: ReadonlyArray<SidebarRowFormOption>;
}

export const SIDEBAR_ROW_LINES: readonly SidebarRowLine[] = ["top", "middle", "bottom"];
export const SIDEBAR_ROW_ZONES: readonly SidebarRowZone[] = ["top", "middle", "bottom", "hidden"];

export const SIDEBAR_ROW_ITEMS: readonly SidebarRowItemMeta[] = [
  { id: "projectIcon", label: "Project icon", canHide: true, defaultZone: "top" },
  { id: "projectName", label: "Project name", canHide: true, defaultZone: "top" },
  { id: "time", label: "Time and status", canHide: true, defaultZone: "top" },
  {
    id: "title",
    label: "Thread title",
    canHide: false,
    defaultZone: "middle",
    defaultForm: "truncate",
    forms: [
      { value: "truncate", label: "One line" },
      { value: "wrap", label: "Wrap" },
    ],
  },
  {
    id: "environment",
    label: "Environment",
    canHide: true,
    defaultZone: "bottom",
    defaultForm: "wide",
    forms: [
      { value: "wide", label: "Icon and name" },
      { value: "compact", label: "Icon only" },
    ],
  },
  {
    id: "branch",
    label: "Branch and worktree",
    canHide: true,
    defaultZone: "hidden",
    defaultForm: "wide",
    forms: [
      { value: "wide", label: "Icon and name" },
      { value: "compact", label: "Icon only" },
    ],
  },
  { id: "terminals", label: "Running terminals", canHide: true, defaultZone: "bottom" },
  { id: "subagents", label: "Running subagents", canHide: true, defaultZone: "bottom" },
  { id: "pullRequest", label: "Pull request", canHide: true, defaultZone: "bottom" },
  { id: "issues", label: "Linked issues", canHide: true, defaultZone: "bottom" },
  { id: "agents", label: "Provider", canHide: true, defaultZone: "bottom" },
];

export const SIDEBAR_ROW_ITEM_MAP: Readonly<Record<SidebarRowItemId, SidebarRowItemMeta>> =
  Object.fromEntries(SIDEBAR_ROW_ITEMS.map((item) => [item.id, item])) as Record<
    SidebarRowItemId,
    SidebarRowItemMeta
  >;

const VALID_ITEM_IDS = new Set<string>(SIDEBAR_ROW_ITEMS.map((i) => i.id));
const VALID_LINES = new Set<string>(SIDEBAR_ROW_LINES);

export const STOCK_SIDEBAR_ROW_LAYOUT_CONFIG: Required<SidebarRowLayoutConfig> = {
  top: ["projectIcon", "projectName", "spacer", "time"],
  middle: ["title:truncate"],
  bottom: ["environment:wide", "spacer", "terminals", "subagents", "pullRequest", "issues", "agents"],
  hidden: ["branch:wide"],
  keep: [],
};

function normalizeForm(id: SidebarRowItemId, rawForm: string | undefined): SidebarRowForm | undefined {
  const meta = SIDEBAR_ROW_ITEM_MAP[id];
  if (!meta.forms || !meta.defaultForm) return undefined;
  if (rawForm && meta.forms.some((opt) => opt.value === rawForm)) {
    return rawForm as SidebarRowForm;
  }
  return meta.defaultForm;
}

export function parseSidebarRowToken(raw: string): SidebarRowLayoutToken | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed === "spacer") return { id: "spacer" };
  const colonIdx = trimmed.indexOf(":");
  const id = (colonIdx >= 0 ? trimmed.slice(0, colonIdx) : trimmed).trim();
  const rawForm = colonIdx >= 0 ? trimmed.slice(colonIdx + 1).trim() : undefined;
  if (!VALID_ITEM_IDS.has(id)) return null;
  const itemId = id as SidebarRowItemId;
  const form = normalizeForm(itemId, rawForm);
  return form ? { id: itemId, form } : { id: itemId };
}

export function formatSidebarRowToken(token: SidebarRowLayoutToken): string {
  if (token.id === "spacer") return "spacer";
  const form = normalizeForm(token.id, token.form);
  return form ? `${token.id}:${form}` : token.id;
}

export function normalizeSidebarRowLayout(
  raw?: SidebarRowLayoutConfig | null,
): NormalizedSidebarRowLayout {
  const hasAnyTokens =
    raw != null &&
    typeof raw === "object" &&
    SIDEBAR_ROW_ZONES.some((zone) => Array.isArray(raw[zone]) && raw[zone]!.length > 0);

  const source: SidebarRowLayoutConfig = hasAnyTokens ? raw! : STOCK_SIDEBAR_ROW_LAYOUT_CONFIG;

  const placed = new Set<SidebarRowItemId>();
  const zones: Record<SidebarRowZone, SidebarRowLayoutToken[]> = {
    top: [],
    middle: [],
    bottom: [],
    hidden: [],
  };

  for (const zone of SIDEBAR_ROW_ZONES) {
    const entries = Array.isArray(source[zone]) ? source[zone]! : [];
    for (const entry of entries) {
      const parsed = parseSidebarRowToken(entry);
      if (!parsed) continue;
      if (parsed.id === "spacer") {
        if (zone !== "hidden") zones[zone].push(parsed);
        continue;
      }
      if (placed.has(parsed.id)) continue;
      placed.add(parsed.id);
      const targetZone: SidebarRowZone =
        zone === "hidden" && !SIDEBAR_ROW_ITEM_MAP[parsed.id].canHide
          ? SIDEBAR_ROW_ITEM_MAP[parsed.id].defaultZone
          : zone;
      zones[targetZone].push(parsed);
    }
  }

  for (const meta of SIDEBAR_ROW_ITEMS) {
    if (placed.has(meta.id)) continue;
    const token: SidebarRowLayoutToken = meta.defaultForm
      ? { id: meta.id, form: meta.defaultForm }
      : { id: meta.id };
    // Never hide title; put other omitted items in hidden so customized layouts don't surprise users.
    const fallbackZone: SidebarRowZone = meta.canHide ? "hidden" : meta.defaultZone;
    zones[fallbackZone].push(token);
    placed.add(meta.id);
  }

  const rawKeep = Array.isArray(raw?.keep) ? raw!.keep : [];
  const keepSet = new Set<SidebarRowLine>();
  for (const line of rawKeep) {
    if (typeof line === "string" && VALID_LINES.has(line)) {
      keepSet.add(line as SidebarRowLine);
    }
  }
  const keep = SIDEBAR_ROW_LINES.filter((line) => keepSet.has(line));

  return {
    top: zones.top,
    middle: zones.middle,
    bottom: zones.bottom,
    hidden: zones.hidden,
    keep,
  };
}

export const STOCK_SIDEBAR_ROW_LAYOUT: NormalizedSidebarRowLayout = normalizeSidebarRowLayout(
  STOCK_SIDEBAR_ROW_LAYOUT_CONFIG,
);

export function serializeSidebarRowLayout(
  layout: NormalizedSidebarRowLayout,
): Required<SidebarRowLayoutConfig> {
  return {
    top: layout.top.map(formatSidebarRowToken),
    middle: layout.middle.map(formatSidebarRowToken),
    bottom: layout.bottom.map(formatSidebarRowToken),
    hidden: layout.hidden.filter((t) => t.id !== "spacer").map(formatSidebarRowToken),
    keep: [...layout.keep],
  };
}

export function isSameHeightRowLayout(layout: NormalizedSidebarRowLayout): boolean {
  return layout.keep.length > 0;
}

export function isDefaultSidebarRowLayout(layout: NormalizedSidebarRowLayout): boolean {
  const a = serializeSidebarRowLayout(layout);
  const b = STOCK_SIDEBAR_ROW_LAYOUT_CONFIG;
  return (
    a.top.join(",") === b.top.join(",") &&
    a.middle.join(",") === b.middle.join(",") &&
    a.bottom.join(",") === b.bottom.join(",") &&
    a.hidden.join(",") === b.hidden.join(",") &&
    a.keep.join(",") === b.keep.join(",")
  );
}

export function isItemHidden(layout: NormalizedSidebarRowLayout, id: SidebarRowItemId): boolean {
  return layout.hidden.some((token) => token.id === id);
}

export function setSidebarRowHeightMode(
  layout: NormalizedSidebarRowLayout,
  mode: "fit" | "same",
): NormalizedSidebarRowLayout {
  return {
    ...layout,
    keep: mode === "same" ? ["middle", "bottom"] : [],
  };
}

export function setSidebarRowItemForm(
  layout: NormalizedSidebarRowLayout,
  itemId: SidebarRowItemId,
  form: SidebarRowForm,
): NormalizedSidebarRowLayout {
  const validForm = normalizeForm(itemId, form);
  if (!validForm) return layout;
  const updateZone = (tokens: ReadonlyArray<SidebarRowLayoutToken>) =>
    tokens.map((token) => (token.id === itemId ? { id: itemId, form: validForm } : token));
  return {
    ...layout,
    top: updateZone(layout.top),
    middle: updateZone(layout.middle),
    bottom: updateZone(layout.bottom),
    hidden: updateZone(layout.hidden),
  };
}

export function moveSidebarRowToken(
  layout: NormalizedSidebarRowLayout,
  fromZone: SidebarRowZone,
  fromIndex: number,
  toZone: SidebarRowZone,
  toIndex: number,
): NormalizedSidebarRowLayout {
  const sourceList = layout[fromZone];
  if (fromIndex < 0 || fromIndex >= sourceList.length) return layout;
  const token = sourceList[fromIndex]!;

  if (token.id !== "spacer" && toZone === "hidden" && !SIDEBAR_ROW_ITEM_MAP[token.id].canHide) {
    return layout;
  }

  if (fromZone === toZone) {
    const adjusted = fromIndex < toIndex
      ? Math.max(0, Math.min(toIndex - 1, sourceList.length - 1))
      : Math.max(0, Math.min(toIndex, sourceList.length - 1));
    if (adjusted === fromIndex) return layout;
  }

  const next: Record<SidebarRowZone, SidebarRowLayoutToken[]> = {
    top: [...layout.top],
    middle: [...layout.middle],
    bottom: [...layout.bottom],
    hidden: [...layout.hidden],
  };

  next[fromZone].splice(fromIndex, 1);

  // Moving a spacer to hidden removes it cleanly.
  if (token.id === "spacer" && toZone === "hidden") {
    return { ...layout, ...next };
  }

  let insertIndex = Math.max(0, Math.min(toIndex, next[toZone].length));
  if (fromZone === toZone && fromIndex < toIndex) {
    insertIndex = Math.max(0, Math.min(toIndex - 1, next[toZone].length));
  }
  next[toZone].splice(insertIndex, 0, token);

  return { ...layout, ...next };
}

export function addSidebarRowSpacer(
  layout: NormalizedSidebarRowLayout,
  zone: SidebarRowLine = "bottom",
): NormalizedSidebarRowLayout {
  return {
    ...layout,
    [zone]: [...layout[zone], { id: "spacer" }],
  };
}

export function removeSidebarRowSpacer(
  layout: NormalizedSidebarRowLayout,
  zone: SidebarRowLine,
  index: number,
): NormalizedSidebarRowLayout {
  const list = layout[zone];
  if (index < 0 || index >= list.length || list[index]?.id !== "spacer") return layout;
  const updated = [...list];
  updated.splice(index, 1);
  return {
    ...layout,
    [zone]: updated,
  };
}

export function buildSidebarRowLayoutPatch(
  layout: NormalizedSidebarRowLayout,
  nowIso = new Date().toISOString(),
): {
  sidebarRowLayout: Required<SidebarRowLayoutConfig>;
  sidebarRowLayoutSetAt: string;
} {
  return {
    sidebarRowLayout: serializeSidebarRowLayout(layout),
    sidebarRowLayoutSetAt: nowIso,
  };
}
