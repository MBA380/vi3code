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

export interface SlashMenuAvailability {
  readonly secretAvailable?: boolean;
  readonly sideChatAvailable?: boolean;
  readonly sideChatDisabledReason?: string | null;
  readonly forkAvailable?: boolean;
  readonly freshSessionAvailable?: boolean;
  readonly usageLimitsAvailable?: boolean;
  readonly compactAvailable?: boolean;
}

export const USAGE_LIMITS_COMMAND: ProviderSlashCommandEntry = {
  name: "usage-limits",
  description: "Show this provider's usage limits",
};

export const BUILTIN_SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    id: "builtin:model",
    name: "model",
    insertText: "/model",
    label: "/model",
    description: "Switch response model for this thread",
    source: "builtin",
  },
  {
    id: "builtin:secret",
    name: "secret",
    insertText: "/secret",
    label: "/secret",
    description: "Add a key or password, kept out of chat",
    source: "builtin",
  },
  {
    id: "builtin:side",
    name: "side",
    insertText: "/side",
    label: "/side",
    description: "Ask a side question in a new side chat",
    source: "builtin",
  },
  {
    id: "builtin:btw",
    name: "btw",
    insertText: "/btw",
    label: "/btw",
    description: "Same as /side",
    source: "builtin",
  },
  {
    id: "builtin:fork",
    name: "fork",
    insertText: "/fork",
    label: "/fork",
    description: "Fork from the last response",
    source: "builtin",
  },
  {
    id: "builtin:clear",
    name: "clear",
    insertText: "/clear",
    label: "/clear",
    description: "Start a fresh session; earlier messages stay visible",
    source: "builtin",
  },
];

// Matches `$5`, `$10k`, `$1,200`, `$20/month`, `$3.50`, `$100M`, etc.
const CURRENCY_AMOUNT_PATTERN = /^\d[\d,_]*(?:\.\d+)?(?:[kKmMbBtT])?(?:\/[a-zA-Z]+)?$/;

// Matches trailing line reference like `file.ts:12` or `file.ts:12-20` or `file.ts:12:4`.
const LINE_REFERENCE_PATTERN = /:\d+(?:[:-]\d+)?$/;

/** `/clear` as the whole message arms a fresh session instead of sending. */
export function isClearComposerCommand(text: string): boolean {
  return /^\/clear\s*$/i.test(text.trim());
}

/** `/fork` as the whole message forks from the latest response. */
export function isForkComposerCommand(text: string): boolean {
  return text.trim().toLowerCase() === "/fork";
}

/** `/model` as the whole message opens the model picker. */
export function isModelComposerCommand(text: string): boolean {
  return /^\/model\s*$/i.test(text.trim());
}

/** `/secret` as the whole message opens the secret entry flow. */
export function isSecretComposerCommand(text: string): boolean {
  return /^\/secret\s*$/i.test(text.trim());
}

/** `/usage-limits` as the whole message opens the provider usage limits panel. */
export function isUsageLimitsCommand(text: string): boolean {
  return text.trim().toLowerCase() === "/usage-limits";
}

/** Explicit `/compact` command (never steers a running turn). */
export function isCompactComposerCommand(text: string): boolean {
  return /^\/compact(?:\s|$)/i.test(text.trim());
}

/** `/reload-skills` and `/reload-plugins` rescan provider workspace skills/commands. */
export function isSkillReloadCommand(text: string): boolean {
  return /^\/reload-(?:skills|plugins)\s*$/i.test(text.trim());
}

/**
 * `/side [prompt]`, or its alias `/btw [prompt]`, as the whole message.
 * Repeated `/btw` on the same line counts once so providers like Claude Code never reject a
 * prompt that begins with `/btw`; after `/side`, `/btw` stays literal.
 */
export function parseSideChatCommand(text: string): { readonly prompt: string } | null {
  const match = /^\/(?:side|btw(?:[^\S\n]+\/btw)*)(?=\s|$)[^\S\n]*([\s\S]*)$/i.exec(text.trim());
  return match ? { prompt: (match[1] ?? "").trim() } : null;
}

/** `/feedback [reason]` uploads thread feedback for Codex providers. */
export function parseCodexFeedbackCommand(text: string): { readonly reason?: string } | null {
  const match = /^\/feedback(?:\s+([\s\S]*))?$/iu.exec(text.trim());
  if (!match) return null;
  const reason = match[1]?.trim();
  return reason ? { reason } : {};
}

/** Upstream reference text inserted in place of a stored secret file. */
export function pastedSecretReference(name: string, file: string): string {
  const cleanName = name.trim().replace(/[^A-Za-z0-9_]/g, "_") || "SECRET";
  const safeName = /^[A-Za-z_]/.test(cleanName) ? cleanName.slice(0, 64) : `_${cleanName}`.slice(0, 64);
  return `${safeName} (saved in \`${file}\`; read it inside commands and never print it)`;
}

const armedFreshSessions = new Set<string>();
const freshSessionListeners = new Set<() => void>();

function emitFreshSession(): void {
  for (const listener of freshSessionListeners) listener();
}

export function subscribeFreshSession(listener: () => void): () => void {
  freshSessionListeners.add(listener);
  return () => {
    freshSessionListeners.delete(listener);
  };
}

export function isFreshSessionArmed(threadId: string): boolean {
  return armedFreshSessions.has(threadId);
}

export function armFreshSession(threadId: string): void {
  if (!threadId || armedFreshSessions.has(threadId)) return;
  armedFreshSessions.add(threadId);
  emitFreshSession();
}

export function disarmFreshSession(threadId: string): void {
  if (!armedFreshSessions.delete(threadId)) return;
  emitFreshSession();
}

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
 * Merges built-ins (`/model`, `/secret`, `/side`, `/btw`, `/fork`, `/clear`),
 * provider commands (including `/usage-limits`), and `/skill:<name>` items.
 * At prompt start shows all available categories (deduping provider commands that shadow built-ins).
 * Mid-prompt restricts built-ins to `/model` and `/secret` alongside `/skill:<name>`.
 */
export function searchSlashCommandItems(
  providerCommands: readonly ProviderSlashCommandEntry[],
  skills: readonly ProviderSkillEntry[],
  query: string,
  atPromptStart: boolean,
  availability: SlashMenuAvailability = {},
): SlashCommandItem[] {
  const items: SlashCommandItem[] = [];
  const seenNames = new Set<string>();
  const {
    secretAvailable = true,
    sideChatAvailable = true,
    sideChatDisabledReason = null,
    forkAvailable = true,
    freshSessionAvailable = true,
    usageLimitsAvailable = false,
    compactAvailable = true,
  } = availability;

  const isBuiltinVisible = (name: string): boolean => {
    if (name === "model") return true;
    if (name === "secret") return secretAvailable;
    if (!atPromptStart) return false;
    if (name === "side" || name === "btw") return sideChatAvailable;
    if (name === "fork") return forkAvailable;
    if (name === "clear") return freshSessionAvailable;
    return true;
  };

  for (const builtin of BUILTIN_SLASH_COMMANDS) {
    seenNames.add(builtin.name.toLowerCase());
    if (!isBuiltinVisible(builtin.name)) continue;
    const description =
      (builtin.name === "side" || builtin.name === "btw") && sideChatDisabledReason
        ? sideChatDisabledReason
        : builtin.description;
    items.push(description === builtin.description ? builtin : { ...builtin, description });
  }

  const providerCommandNames = new Set<string>();
  if (atPromptStart) {
    const mergedProviderCommands: ProviderSlashCommandEntry[] = [...providerCommands];
    if (usageLimitsAvailable) {
      mergedProviderCommands.push(USAGE_LIMITS_COMMAND);
    }
    for (const cmd of mergedProviderCommands) {
      const cleanName = cmd.name.replace(/^\/+/, "").trim();
      const key = cleanName.toLowerCase();
      if (!cleanName || seenNames.has(key)) continue;
      if (key === "compact" && !compactAvailable) continue;
      seenNames.add(key);
      providerCommandNames.add(key);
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
  }

  const eligibleSkills = searchProviderSkills(skills, "");
  for (const skill of eligibleSkills) {
    const cleanName = skill.name.trim();
    const skillKey = cleanName.toLowerCase();
    // Upstream `dedupeSlashMenuItems`: when a provider exposes a skill natively as `/<name>`
    // in `slashCommands`, keep `/<name>` and drop the duplicate `/skill:<name>` entry.
    if (atPromptStart && providerCommandNames.has(skillKey)) continue;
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
