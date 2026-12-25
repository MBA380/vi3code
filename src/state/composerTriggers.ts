export type ComposerTriggerKind = "mention" | "skill" | "slash";

export interface ComposerTrigger {
  readonly kind: ComposerTriggerKind;
  readonly query: string;
  readonly start: number;
  readonly end: number;
  readonly atPromptStart: boolean;
}

export interface ProviderSkillEntry {
  readonly name: string;
  readonly description?: string;
  readonly path?: string;
  readonly scope?: string;
  readonly enabled?: boolean;
  readonly displayName?: string;
  readonly shortDescription?: string;
  readonly userInvocable?: boolean;
}

export interface ProviderSlashCommandEntry {
  readonly name: string;
  readonly description?: string;
  readonly input?: { readonly hint: string };
}

export interface SlashCommandItem {
  readonly id: string;
  readonly name: string;
  readonly insertText: string;
  readonly label: string;
  readonly description?: string;
  readonly source: "builtin" | "provider" | "skill";
  readonly hint?: string;
}

export const BUILTIN_SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    id: "builtin:model",
    name: "model",
    insertText: "/model",
    label: "/model",
    description: "Switch model",
    source: "builtin",
  },
  {
    id: "builtin:fork",
    name: "fork",
    insertText: "/fork",
    label: "/fork",
    description: "Fork current thread",
    source: "builtin",
  },
  {
    id: "builtin:clear",
    name: "clear",
    insertText: "/clear",
    label: "/clear",
    description: "Start a fresh session / clear context",
    source: "builtin",
  },
];

// Matches `$5`, `$10k`, `$1,200`, `$20/month`, `$3.50`, `$100M`, etc.
const CURRENCY_AMOUNT_PATTERN = /^\d[\d,_]*(?:\.\d+)?(?:[kKmMbBtT])?(?:\/[a-zA-Z]+)?$/;

// Matches trailing line reference like `file.ts:12` or `file.ts:12-20` or `file.ts:12:4`.
const LINE_REFERENCE_PATTERN = /:\d+(?:[:-]\d+)?$/;

/** Returns true for currency literals like `$5`, `$10k`, `$20/month`. */
export function isCurrencyAmountQuery(query: string): boolean {
  if (!query) return false;
  return CURRENCY_AMOUNT_PATTERN.test(query);
}

/** Returns true for line-reference mentions like `file.ts:12-20`. */
export function isLineReferenceQuery(query: string): boolean {
  if (!query) return false;
  return LINE_REFERENCE_PATTERN.test(query);
}

/** Returns true when a `/` token looks like a filesystem path (contains a second `/` or `\`). */
export function isPathWord(token: string): boolean {
  if (!token.startsWith("/")) return false;
  const rest = token.slice(1);
  return rest.includes("/") || rest.includes("\\");
}

/** True when only whitespace appears before `start`. */
export function isTriggerAtPromptStart(text: string, start: number): boolean {
  return text.slice(0, start).trim().length === 0;
}

/**
 * Detects an active `@` mention, `$` skill, or `/` slash-command trigger at `caret`.
 * Suppresses currency amounts (`$5`, `$10k`, `$20/month`), line references (`@file.ts:12-20`),
 * and filesystem paths (`/src/foo.ts`).
 */
export function detectComposerTrigger(text: string, caret: number): ComposerTrigger | null {
  const end = Math.max(0, Math.min(caret, text.length));
  let start = end;
  while (start > 0 && !/\s/.test(text[start - 1]!)) {
    start -= 1;
  }
  const token = text.slice(start, end);
  if (!token) return null;

  const prefix = token[0];
  const query = token.slice(1);
  const atPromptStart = isTriggerAtPromptStart(text, start);

  if (prefix === "@") {
    if (isLineReferenceQuery(query)) return null;
    return { kind: "mention", query, start, end, atPromptStart };
  }

  if (prefix === "$") {
    if (isCurrencyAmountQuery(query)) return null;
    return { kind: "skill", query, start, end, atPromptStart };
  }

  if (prefix === "/") {
    if (isPathWord(token)) return null;
    return { kind: "slash", query, start, end, atPromptStart };
  }

  return null;
}

function scoreField(value: string | undefined, normalizedQuery: string, baseWeight: number): number {
  if (!value) return 0;
  const lower = value.toLowerCase();
  if (lower === normalizedQuery) return baseWeight + 300;
  if (lower.startsWith(normalizedQuery)) return baseWeight + 200;
  if (lower.includes(normalizedQuery)) return baseWeight + 100;
  return 0;
}

/**
 * Filters eligible provider skills (`enabled !== false && userInvocable !== false`),
 * deduplicates by `name`, and ranks matches by `name > displayName > shortDescription > description > scope`.
 */
export function searchProviderSkills(
  skills: readonly ProviderSkillEntry[],
  query: string,
): ProviderSkillEntry[] {
  const seen = new Set<string>();
  const eligible: ProviderSkillEntry[] = [];

  for (const skill of skills) {
    if (skill.enabled === false || skill.userInvocable === false) continue;
    const key = skill.name.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    eligible.push(skill);
  }

  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return eligible.sort((a, b) => a.name.localeCompare(b.name));
  }

  const ranked: Array<{ skill: ProviderSkillEntry; score: number }> = [];
  for (const skill of eligible) {
    const score =
      scoreField(skill.name, normalizedQuery, 5000) ||
      scoreField(skill.displayName, normalizedQuery, 4000) ||
      scoreField(skill.shortDescription, normalizedQuery, 3000) ||
      scoreField(skill.description, normalizedQuery, 2000) ||
      scoreField(skill.scope, normalizedQuery, 1000);
    if (score > 0) {
      ranked.push({ skill, score });
    }
  }

  ranked.sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name));
  return ranked.map((item) => item.skill);
}

/**
 * Merges built-ins (`/model`, `/fork`, `/clear`), provider commands, and `/skill:<name>` items.
 * At prompt start shows all categories (deduping `/fork` and `/clear` built-ins).
 * Mid-prompt restricts to `/model` and `/skill:<name>`.
 */
export function searchSlashCommandItems(
  providerCommands: readonly ProviderSlashCommandEntry[],
  skills: readonly ProviderSkillEntry[],
  query: string,
  atPromptStart: boolean,
): SlashCommandItem[] {
  const items: SlashCommandItem[] = [];
  const seenNames = new Set<string>();

  if (atPromptStart) {
    for (const builtin of BUILTIN_SLASH_COMMANDS) {
      items.push(builtin);
      seenNames.add(builtin.name.toLowerCase());
    }
    for (const cmd of providerCommands) {
      const cleanName = cmd.name.replace(/^\/+/, "").trim();
      const key = cleanName.toLowerCase();
      if (!cleanName || seenNames.has(key)) continue;
      seenNames.add(key);
      items.push({
        id: `provider:${cleanName}`,
        name: cleanName,
        insertText: `/${cleanName}`,
        label: `/${cleanName}`,
        ...(cmd.description ? { description: cmd.description } : {}),
        source: "provider",
        ...(cmd.input?.hint ? { hint: cmd.input.hint } : {}),
      });
    }
  } else {
    const modelBuiltin = BUILTIN_SLASH_COMMANDS.find((c) => c.name === "model");
    if (modelBuiltin) items.push(modelBuiltin);
  }

  const eligibleSkills = searchProviderSkills(skills, "");
  for (const skill of eligibleSkills) {
    const cleanName = skill.name.trim();
    const skillCmdName = `skill:${cleanName}`;
    const desc = skill.shortDescription ?? skill.description;
    items.push({
      id: `skill:${cleanName}`,
      name: skillCmdName,
      insertText: `/skill:${cleanName}`,
      label: `/skill:${cleanName}`,
      ...(desc ? { description: desc } : {}),
      source: "skill",
    });
  }

  const normalizedQuery = query.trim().replace(/^\/+/, "").toLowerCase();
  if (!normalizedQuery) return items;

  const ranked: Array<{ item: SlashCommandItem; score: number }> = [];
  for (const item of items) {
    const score =
      scoreField(item.name, normalizedQuery, 4000) ||
      scoreField(item.label, normalizedQuery, 3000) ||
      scoreField(item.description, normalizedQuery, 1000);
    if (score > 0) {
      ranked.push({ item, score });
    }
  }

  ranked.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  return ranked.map((entry) => entry.item);
}
