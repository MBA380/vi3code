import type { ModelSelection, ProjectShell, ServerConfigSnapshot } from "../protocol/types";

export function isScratchProject(project?: Pick<ProjectShell, "title" | "workspaceRoot"> | null): boolean {
  return !project || !project.title.trim() || /^(scratch|no project)$/i.test(project.title.trim())
    || /[\\/]\.t3[\\/]scratch([\\/]|$)/i.test(project.workspaceRoot);
}

const monogramPalette = ["#fcd58c", "#c4b5fd", "#8ddaff", "#81e4c3", "#fda4af", "#a5b4fc"];

export function getProjectMonogram(project?: Pick<ProjectShell, "title"> | null) {
  const title = project?.title.trim() ?? "";
  const words: string[] = title.match(/[\p{L}\p{N}]+/gu) ?? [];
  const initials = (words.length > 1
    ? Array.from(words[0])[0] + Array.from(words[1])[0]
    : Array.from(words[0] ?? title).slice(0, 2).join("")).toUpperCase();
  let hash = 0;
  for (const letter of title) hash = (hash * 31 + letter.codePointAt(0)!) >>> 0;
  const fg = monogramPalette[hash % monogramPalette.length];
  return { initials, bg: fg + "1a", fg, border: fg + "4d" };
}

function titleCase(slug: string): string {
  return slug.split(/[\s_-]+/).filter(Boolean).map(word => word[0].toUpperCase() + word.slice(1)).join(" ");
}

export function formatEffortLabel(effort?: string | null): string {
  const value = effort?.trim().toLowerCase() ?? "";
  return value === "xhigh" ? "X-High" : titleCase(value);
}

export function formatModelSlug(modelId?: string | null): string {
  const slug = modelId?.trim().split("/").pop();
  if (!slug) return "Default";
  const versioned = /^claude[-_]/i.test(slug)
    ? slug.replace(/\b(\d{1,2})-(\d{1,2})\b/, "$1.$2") : slug;
  return titleCase(versioned).replace(/^gpt (?=\d)/i, "GPT-").replace(/^gpt\b/i, "GPT");
}

export function resolveModelDisplay(
  modelSelection?: ModelSelection | null,
  providers?: ServerConfigSnapshot["providers"] | null,
) {
  const rawModelId = modelSelection?.model?.trim() || null;
  const id = modelSelection?.instanceId || modelSelection?.provider;
  const provider = id
    ? providers?.find(p => p.instanceId === id) ?? providers?.find(p => p.driverKind === id)
    : providers?.find(p => p.models.some(model => model.id === rawModelId));
  const providerId = provider?.instanceId ?? id ?? "";
  const model = provider?.models.find(model => model.id === rawModelId);
  const raw = modelSelection?.options;
  const options = Array.isArray(raw)
    ? Object.fromEntries(raw.filter(o => typeof o?.id === "string").map(o => [o.id, o.value]))
    : raw;
  const reasoning = model?.options?.find(option => option.role === "reasoning");
  const effort = (reasoning && options?.[reasoning.id]) ?? options?.reasoningEffort
    ?? options?.effort ?? options?.reasoning_effort ?? options?.thought_level ?? options?.thinkingLevel;
  return {
    providerId,
    driverKind: provider?.driverKind,
    providerLabel: provider?.displayName?.trim() || titleCase(providerId) || "Default",
    modelLabel: model?.label?.trim() || formatModelSlug(rawModelId),
    effortLabel: typeof effort === "string" ? formatEffortLabel(effort) || null : null,
    rawModelId,
  };
}
