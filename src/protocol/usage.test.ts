import { describe, expect, it } from "vitest";
import {
  orderedWindows,
  usageRange,
  periodKeys,
  parseUsageProviders,
  pickWindow,
  resetLabel,
  usageMetrics,
  type UsageWindow,
} from "./usage";

import { usageReport } from "./usageReport";

const now = Date.UTC(2026, 11, 21);
const session: UsageWindow = {
  id: "primary",
  label: "Session",
  kind: "session",
  usedPercent: 51,
  resetsAt: new Date(now + 245 * 60000).toISOString(),
  windowDurationMins: 300,
};
const weekly: UsageWindow = {
  id: "secondary",
  label: "Weekly",
  kind: "weekly",
  usedPercent: 19,
  resetsAt: new Date(now + 147 * 3600000).toISOString(),
  windowDurationMins: 10080,
};

describe("usage indicator", () => {
  it("shows both main periods first regardless of the bottom bar selection", () => {
    const scoped = { ...session, id: "special", label: "Other session" };
    const windows = [scoped, weekly, session];
    expect(pickWindow(windows, weekly.id)).toBe(weekly);
    expect(orderedWindows(windows)).toEqual([session, weekly, scoped]);
    expect(orderedWindows([weekly])).toEqual([weekly]);
    expect(orderedWindows([])).toEqual([]);
    expect(windows).toEqual([scoped, weekly, session]);
  });

  it("uses inclusive local calendar days for summary requests", () => {
    const today = new Date(2026, 0, 3, 0, 1);
    expect(usageRange(7, today)).toMatchObject({ sinceDay: "2025-12-28", untilDay: "2026-01-03" });
    expect(periodKeys(usageRange(7, today))).toHaveLength(7);
  });

  it("anchors 24 hourly buckets to the minute, even across changes in local time", () => {
    const end = new Date("2026-03-08T19:45:27Z");
    const range = usageRange(1, end);
    expect(range).toMatchObject({
      sinceTime: "2026-03-07T19:45:00.000Z",
      untilTime: "2026-03-08T19:45:00.000Z",
      resolution: "hour",
    });
    const keys = periodKeys(range);
    expect(keys).toHaveLength(24);
    expect(keys[0]).toEqual(range.sinceTime);
    expect(keys.at(-1)).toBe("2026-03-08T18:45:00.000Z");
  });

  it("keeps providers distinct and counts cache writes and reasoning exactly once", () => {
    const range = usageRange(7, new Date(2026, 0, 3));
    const bucket = {
      day: range.untilDay,
      fastCostUsd: 0.1,
      speedPremiumUsd: 0.05,
      categoryCostUsd: { input: 0.1, cacheRead: 0.04, cacheWrite: 0.01, output: 0.1 },
      cacheSavingsUsd: 0.15,
      pricedCachedInputTokens: 20,
      provider: "codex",
      model: "one",
      totals: {
        uncachedInputTokens: 100,
        cachedInputTokens: 20,
        cacheCreationTokens: 5,
        outputTokens: 30,
        reasoningTokens: 10,
      },
      costUsd: 0.25,
      unpricedRecords: 0,
    };
    const summary = {
      range,
      sources: [
        { fingerprint: { provider: "codex" }, status: "ok", distinctSessions: 1 },
        { fingerprint: { provider: "other" }, status: "ok", distinctSessions: 3 },
      ],
      buckets: [
        bucket,
        { ...bucket, day: range.sinceDay, unpricedRecords: 1, pricedCachedInputTokens: 10 },
        { ...bucket, provider: "other" },
      ],
    };
    const all = usageReport(summary);
    expect(all.models).toHaveLength(2);
    expect(all.sessionCount).toBe(4);
    const report = usageReport(summary, new Set(["other"]));
    expect(report.sessionCount).toBe(1);
    expect(report.periods.map((p) => p.tokens)).toEqual([155, 0, 0, 0, 0, 0, 155]);
    expect(report.cost).toMatchObject({ input: 0.2, fast: 0.2, premium: 0.1, savings: 0.3 });
    expect(report.savingsStatus).toBe("partial");
    expect(report.models).toMatchObject([
      {
        provider: "codex",
        model: "one",
        input: 200,
        written: 10,
        thinking: 20,
        cached: 40,
        output: 60,
        tokens: 310,
        usd: 0.5,
        unpriced: true,
      },
    ]);
  });

  it("keeps unpriced hourly records visible without inferring savings or a session count", () => {
    const range = usageRange(1);
    const b = {
      provider: "other",
      model: "unknown",
      day: range.sinceDay,
      hourStart: range.sinceTime,
      costUsd: 0,
      unpricedRecords: 1,
      totals: {
        uncachedInputTokens: 1,
        cachedInputTokens: 5,
        cacheCreationTokens: 0,
        outputTokens: 4,
        reasoningTokens: 2,
      },
    };
    const report = usageReport({ range, buckets: [b] });
    expect(report.sessionCount).toBeNull();
    expect(report.savingsStatus).toBe("unavailable");
    expect(report.periods[0].series.get("other")).toMatchObject({
      tokens: 10,
      priced: false,
      unpriced: true,
    });
    expect(report.periods[1].tokens).toBe(0);
  });

  it("chooses one session by default, falling back to weekly when the session is missing", () => {
    expect(pickWindow([weekly, session])).toBe(session);
    expect(pickWindow([weekly], session.id)).toBe(weekly);
    expect(pickWindow([session, weekly], weekly.id)).toBe(weekly);
    expect(pickWindow([])).toBeUndefined();
  });

  it("prefers the ordinary quota and respects model-specific choices", () => {
    const scoped = { ...session, id: "3p", label: "Claude and GPT session" };
    expect(pickWindow([scoped, session])).toBe(session);
    expect(pickWindow([session, scoped], "3p")).toBe(scoped);
  });

  it("rejects unrelated periods and invalid samples but retains a depleted session", () => {
    const providers = parseUsageProviders([
      null,
      { instanceId: "off", enabled: false },
      {
        instanceId: "work",
        driver: "codex",
        usageLimits: {
          windows: [
            { ...session, windowDurationMins: 60 },
            { ...weekly, kind: "monthly" },
            null,
            { ...session, usedPercent: NaN },
            { ...session, usedPercent: 100 },
            weekly,
          ],
        },
      },
    ]);
    expect(providers).toHaveLength(1);
    expect(providers[0].windows).toHaveLength(2);
    expect(pickWindow(providers[0].windows)?.usedPercent).toBe(100);
  });

  it("matches T3 Code's remaining-time marks and mirrors them in used mode", () => {
    expect(usageMetrics(session, now, false)).toMatchObject({ percent: 49, pace: 82 });
    expect(usageMetrics(weekly, now, false)).toMatchObject({ percent: 81, pace: 88 });
    expect(usageMetrics(session, now, true)).toMatchObject({ percent: 51, pace: 18 });
    expect(usageMetrics(session, now + 95 * 60000, false).pace).toBe(50);
    expect(resetLabel(245 * 60000)).toBe("4h 5m");
    expect(resetLabel(147 * 3600000)).toBe("6d 3h");
  });

  it("keeps pace within the bar and omits it without a reset clock or duration", () => {
    expect(usageMetrics(session, now - 3600000, false).pace).toBe(100);
    expect(usageMetrics(session, now + 300 * 60000, false).pace).toBe(0);
    expect(usageMetrics({ ...session, resetsAt: undefined }, now, false).pace).toBeNull();
    expect(usageMetrics({ ...session, windowDurationMins: undefined }, now, false).pace).toBeNull();
  });

  it("BUG-P35: filters non-string entries from modelIds", () => {
    const providers = parseUsageProviders([
      {
        instanceId: "work",
        driver: "codex",
        usageLimits: {
          windows: [
            { ...session, modelIds: ["gpt-5", 123, null, "gpt-5-mini"] },
            { ...weekly, modelIds: [42, {}] },
          ],
        },
      },
    ]);
    expect(providers[0]?.windows[0]?.modelIds).toEqual(["gpt-5", "gpt-5-mini"]);
    expect(providers[0]?.windows[1]?.modelIds).toBeUndefined();
  });
});
