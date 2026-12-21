import { periodKeys, type UsageBucket, type UsageSummary } from "./usage";

export type Metric = "Cost" | "Tokens" | "Limits";
export type Measure = "usd" | "tokens";
function amounts() {
  return {
    usd: 0,
    tokens: 0,
    input: 0,
    cached: 0,
    written: 0,
    output: 0,
    thinking: 0,
    priced: false,
    unpriced: false,
  };
}
export type Amounts = ReturnType<typeof amounts>;

function accumulate(row: Amounts, b: UsageBucket) {
  const t = b?.totals;
  if (!t) return;
  row.usd += b.costUsd || 0;
  row.input += t.uncachedInputTokens || 0;
  row.cached += t.cachedInputTokens || 0;
  row.written += t.cacheCreationTokens || 0;
  row.output += t.outputTokens || 0;
  // Reasoning is included in output, including on providers reporting cache writes.
  row.thinking += Math.min(t.reasoningTokens || 0, t.outputTokens || 0);
  row.tokens = row.input + row.cached + row.written + row.output;
  row.unpriced ||= (b.unpricedRecords ?? 0) > 0 || b.costSource === "unpriced";
  row.priced ||=
    (b.costUsd || 0) > 0 ||
    (b.costSource !== "unpriced" && (!b.unpricedRecords || b.unpricedRecords < (b.records ?? 1)));
}

export function usageReport(summary: UsageSummary, hidden: ReadonlySet<string> = new Set()) {
  const total = amounts();
  const sessions = new Map<string, number>();
  // Session counts in individual buckets overlap across models and dates.
  for (const source of summary.sources ?? []) {
    const id = source.fingerprint?.provider;
    if (!id || hidden.has(id) || !Number.isFinite(source.distinctSessions)) continue;
    sessions.set(id, (sessions.get(id) ?? 0) + source.distinctSessions);
  }
  const providers = new Map<string, Amounts>();
  const models = new Map<string, Amounts & { provider: string; model: string }>();
  const periods = periodKeys(summary.range).map((key) => ({
    key,
    ...amounts(),
    series: new Map<string, Amounts>(),
  }));
  const lookup = new Map(periods.map((period) => [period.key, period]));
  const hourlyLookup = new Map<number, (typeof periods)[number]>();
  for (const period of periods) {
    if (period.key.includes("T")) {
      const ms = Date.parse(period.key);
      if (Number.isFinite(ms)) hourlyLookup.set(Math.floor(ms / 3600000), period);
    }
  }
  const cost = { input: 0, read: 0, write: 0, output: 0, fast: 0, ultrafast: 0, premium: 0, savings: 0 };
  let savingsMissing = false,
    savingsKnown = false,
    reported = false,
    estimated = false;
  for (const b of Array.isArray(summary?.buckets) ? summary.buckets : []) {
    if (!b || !b.totals || hidden.has(b.provider)) continue;
    const key = JSON.stringify([b.provider, b.model]);
    const model = models.get(key) ?? { provider: b.provider, model: b.model, ...amounts() };
    const provider = providers.get(b.provider) ?? amounts();
    accumulate(model, b);
    accumulate(provider, b);
    accumulate(total, b);
    models.set(key, model);
    providers.set(b.provider, provider);
    const period =
      lookup.get(b.hourStart ?? b.day) ??
      (b.hourStart ? hourlyLookup.get(Math.floor(Date.parse(b.hourStart) / 3600000)) : undefined);
    if (period) {
      const point = period.series.get(b.provider) ?? amounts();
      accumulate(point, b);
      period.series.set(b.provider, point);
      accumulate(period, b);
    }
    const c = b.categoryCostUsd;
    cost.input += c?.input ?? 0;
    cost.read += c?.cacheRead ?? 0;
    cost.write += c?.cacheWrite ?? 0;
    cost.output += c?.output ?? 0;
    cost.fast += b.fastCostUsd ?? 0;
    cost.ultrafast += b.ultrafastCostUsd ?? 0;
    cost.premium += b.speedPremiumUsd ?? 0;
    reported ||= b.costSource === "providerReported";
    estimated ||= b.costSource === "modelPriced";
    const cached = b.totals.cachedInputTokens;
    if (cached) {
      cost.savings += b.cacheSavingsUsd ?? 0;
      const covered =
        b.pricedCachedInputTokens ?? (b.costSource === "modelPriced" && !b.unpricedRecords ? cached : 0);
      savingsMissing ||= b.cacheSavingsUsd == null || covered < cached;
      savingsKnown ||= b.cacheSavingsUsd != null && (covered > 0 || b.cacheSavingsUsd !== 0);
    }
  }
  return {
    total,
    providers,
    models: [...models.values()],
    periods,
    cost,
    sessions,
    sessionCount: [...providers.keys()].every((id) => sessions.has(id))
      ? [...providers.keys()].reduce((sum, id) => sum + (sessions.get(id) ?? 0), 0)
      : null,
    savingsStatus: !savingsMissing ? "complete" : savingsKnown ? "partial" : "unavailable",
    source: reported
      ? estimated
        ? "Reported and estimated"
        : "Provider reported"
      : estimated
        ? "API estimate"
        : null,
  };
}
export type ReportData = ReturnType<typeof usageReport>;
