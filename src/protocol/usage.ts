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
  return [
    {
      id,
      kind,
      ...(Array.isArray((raw as UsageWindow).modelIds) ? { modelIds: (raw as UsageWindow).modelIds } : {}),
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

// Minimal view of server.getUsageSummary for sessions without the installed client.
export interface UsageSummary {
  buckets: {
    provider: string;
    model: string;
    totals: {
      uncachedInputTokens: number;
      cachedInputTokens: number;
      cacheCreationTokens: number;
      outputTokens: number;
      reasoningTokens: number;
    };
    costUsd: number;
    unpricedRecords: number;
  }[];
  accessRequests?: unknown[];
  sources?: { status: string }[];
}

export function usageRange(days: number, today = new Date()) {
  const start = new Date(today);
  start.setDate(start.getDate() - days + 1);
  const day = (d: Date) =>
    [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join(
      "-",
    );
  return {
    sinceDay: day(start),
    untilDay: day(today),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

export function usageByModel(summary: UsageSummary, provider: string) {
  const rows = new Map<
    string,
    {
      provider: string;
      model: string;
      tokens: number;
      input: number;
      output: number;
      cached: number;
      usd: number;
      unpriced: boolean;
    }
  >();
  for (const b of summary.buckets) {
    if (provider && provider !== b.provider) continue;
    const key = b.provider + ":" + b.model;
    const row = rows.get(key) ?? {
      provider: b.provider,
      model: b.model,
      tokens: 0,
      input: 0,
      output: 0,
      cached: 0,
      usd: 0,
      unpriced: false,
    };
    const t = b.totals;
    row.input += t.uncachedInputTokens + t.cachedInputTokens + t.cacheCreationTokens;
    row.cached += t.cachedInputTokens;
    // Output already includes reasoning tokens in T3's contract.
    row.output += t.outputTokens;
    row.tokens = row.input + row.output;
    row.usd += b.costUsd;
    row.unpriced ||= b.unpricedRecords > 0;
    rows.set(key, row);
  }
  return Array.from(rows.values());
}
