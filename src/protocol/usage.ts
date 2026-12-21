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
      ...(Array.isArray((raw as UsageWindow).modelIds)?{modelIds:(raw as UsageWindow).modelIds}:{}),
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
