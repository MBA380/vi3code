export interface UsageWindow {
  id: string;
  label: string;
  kind: "session" | "weekly";
  usedPercent: number;
  modelIds?: string[];
  resetsAt?: string;
  windowDurationMins?: number;
}

export interface UsageProvider {
  instanceId: string;
  driver: string;
  label: string;
  windows: UsageWindow[];
  notice?: string;
}

const providerNames: Record<string, string> = {
  codex: "Codex",
  claudeAgent: "Claude",
  antigravity: "Antigravity",
};

function parseWindow(raw: unknown): UsageWindow[] {
  if (!raw || typeof raw !== "object") return [];
  const { id, label, kind, usedPercent, resetsAt, windowDurationMins } = raw as Partial<UsageWindow>;
  if (
    typeof id !== "string" ||
    !id ||
    (kind !== "session" && kind !== "weekly") ||
    typeof usedPercent !== "number" ||
    !Number.isFinite(usedPercent)
  )
    return [];
  // Some providers call any short quota a session. Don't label a different period as 5h.
  if (kind === "session" && windowDurationMins && windowDurationMins !== 300) return [];
  const rawModelIds = (raw as UsageWindow).modelIds;
  const modelIds = Array.isArray(rawModelIds)
    ? rawModelIds.filter((entry): entry is string => typeof entry === "string")
    : undefined;
  return [
    {
      id,
      kind,
      ...(modelIds && modelIds.length > 0 ? { modelIds } : {}),
      label: typeof label === "string" && label.trim() ? label : kind,
      usedPercent: Math.max(0, Math.min(100, usedPercent)),
      resetsAt: typeof resetsAt === "string" && Number.isFinite(Date.parse(resetsAt)) ? resetsAt : undefined,
      windowDurationMins:
        typeof windowDurationMins === "number" && windowDurationMins > 0 ? windowDurationMins : undefined,
    },
  ];
}

// Keep only display data from the config stream. Never persist provider credentials or usage.
export function parseUsageProviders(raw: unknown): UsageProvider[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((provider): UsageProvider[] => {
    if (!provider || provider.enabled === false || typeof provider.instanceId !== "string") return [];
    const driver = String(provider.driver ?? provider.driverKind ?? provider.instanceId);
    const limits = provider.usageLimits;
    const windows = Array.isArray(limits?.windows) ? limits.windows.flatMap(parseWindow) : [];
    const notice = limits?.needsUsageAccess
      ? "Allow usage access in T3 Code to see this provider."
      : limits?.unavailable?.reason === "probeFailed"
        ? "Refresh failed. Showing the last reported data."
        : !windows.length
          ? "No 5-hour or weekly limit reported."
          : undefined;
    return [
      {
        instanceId: provider.instanceId,
        driver,
        label: String(provider.displayName || providerNames[driver] || provider.instanceId),
        windows,
        notice,
      },
    ];
  });
}

// Show both primary limits first, then any additional model-specific allowances.
export function orderedWindows(windows: readonly UsageWindow[]) {
  const ordinary = (kind: UsageWindow["kind"]) =>
    windows.find(
      (w) => w.kind === kind && (kind === "session" ? /^(session|5h)$/i : /^weekly$/i).test(w.label),
    );
  const primary = [ordinary("session"), ordinary("weekly")].filter((w): w is UsageWindow => !!w);
  return [...primary, ...windows.filter((w) => !primary.includes(w))];
}

export function pickWindow(windows: readonly UsageWindow[], preferredId?: string) {
  const session = windows.filter((w) => w.kind === "session");
  const weekly = windows.filter((w) => w.kind === "weekly");
  return (
    windows.find((w) => w.id === preferredId) ??
    session.find((w) => /^session$|^5h$/i.test(w.label)) ??
    session[0] ??
    weekly.find((w) => /^weekly$/i.test(w.label)) ??
    weekly[0]
  );
}

export function usageMetrics(window: UsageWindow, now: number, showUsed: boolean) {
  const remaining = Math.round(100 - window.usedPercent);
  const leftMs = window.resetsAt ? Math.max(0, Date.parse(window.resetsAt) - now) : null;
  const duration = window.windowDurationMins;
  const timeLeft =
    leftMs !== null && duration ? Math.round(100 * Math.min(1, leftMs / (duration * 60000))) : null;
  return {
    percent: showUsed ? 100 - remaining : remaining,
    pace: timeLeft === null ? null : showUsed ? 100 - timeLeft : timeLeft,
    leftMs,
  };
}

export function resetLabel(ms: number) {
  if (ms <= 0) return "now";
  if (ms < 60000) return "<1m";
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

// Fields consumed from server.getUsageSummary. Older servers omit detailed pricing.
export interface UsageBucket {
  provider: string;
  model: string;
  day: string;
  hourStart?: string;
  totals: {
    uncachedInputTokens: number;
    cachedInputTokens: number;
    cacheCreationTokens: number;
    outputTokens: number;
    reasoningTokens: number;
  };
  costUsd: number;
  costSource?: "unpriced" | "modelPriced" | "providerReported";
  records?: number;
  unpricedRecords: number;
  categoryCostUsd?: { input: number; cacheRead: number; cacheWrite: number; output: number };
  fastCostUsd?: number;
  ultrafastCostUsd?: number;
  speedPremiumUsd?: number;
  pricedCachedInputTokens?: number;
  cacheSavingsUsd?: number;
}

export interface UsageSummary {
  buckets: UsageBucket[];
  accessRequests?: unknown[];
  sources?: { status: string; fingerprint: { provider: string }; distinctSessions: number }[];
  range: ReturnType<typeof usageRange>;
}

const HOUR = 3600000;
const dayKey = (d: Date) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join(
    "-",
  );

export function usageRange(days: number, today = new Date()) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  if (days === 1) {
    const end = new Date(Math.floor(today.getTime() / 60000) * 60000);
    const start = new Date(end.getTime() - 24 * HOUR);
    return {
      sinceDay: dayKey(start),
      untilDay: dayKey(end),
      timeZone,
      resolution: "hour" as const,
      sinceTime: start.toISOString(),
      untilTime: end.toISOString(),
    };
  }
  const start = new Date(today);
  start.setDate(start.getDate() - days + 1);
  return { sinceDay: dayKey(start), untilDay: dayKey(today), timeZone };
}

export function periodKeys(range: UsageSummary["range"]) {
  const keys: string[] = [];
  if (range.sinceTime && range.untilTime) {
    for (let ms = Date.parse(range.sinceTime); ms < Date.parse(range.untilTime); ms += HOUR)
      keys.push(new Date(ms).toISOString());
  } else {
    // Day keys are calendar dates. March through them independently of local DST changes.
    for (let ms = Date.parse(range.sinceDay); ms <= Date.parse(range.untilDay); ms += 24 * HOUR)
      keys.push(new Date(ms).toISOString().slice(0, 10));
  }
  return keys;
}
