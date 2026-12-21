import { describe, expect, it } from "vitest";
import { parseUsageProviders, pickWindow, resetLabel, usageMetrics, type UsageWindow } from "./usage";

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
});
