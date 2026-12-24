import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronDown, Gauge, RefreshCw, RotateCw, X } from "lucide-react";
import type { BackendAdapter } from "../protocol/types";
import {
  orderedWindows,
  usageMetrics,
  resetLabel,
  type UsageProvider,
  type UsageSummary,
} from "../protocol/usage";
import { loadPreferences, useDevicePreferences } from "../state/preferences";
import { workspaceStore } from "../state/store";
import { UsageTrack } from "./UsageIndicator";
import { ProviderGlyph } from "./ProviderGlyph";
import { providerColor, UsageDashboard, providerName } from "./UsageDashboard";
import type { Metric } from "../protocol/usageReport";
import "./usage.css";

interface Props {
  backend: BackendAdapter | null;
  providers: readonly UsageProvider[];
}
const close = () => workspaceStore.setActiveModal(null);

export function UsageReport({ backend, providers }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [native, setNative] = useState(false);
  const unavailable = useCallback(() => {
    setNative(false);
    workspaceStore.pushToast("T3 Code usage did not open. Showing this environment’s usage.", "warning");
  }, []);
  const installed = !!import.meta.env.VI3_SETTINGS && !!window.desktopBridge && backend?.mode === "desktop";
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (!el.open) el.showModal();
    el.querySelector<HTMLElement>(".ur-shell")?.focus();
    return () => {
      if (el.open) el.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label="Usage"
      className={native ? "vi-native-usage" : "vi-usage-report"}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      {native ? (
        <InstalledUsage onUnavailable={unavailable} onBasic={() => setNative(false)} />
      ) : (
        <UsageOverview
          backend={backend}
          providers={providers}
          openInstalled={installed ? () => setNative(true) : undefined}
        />
      )}
    </dialog>
  );
}

// Reuse the same installed T3 client, origin and preload bridge as native Settings.
// Its own modal handles nested dialogs, price overrides, environment selection and shortcuts.
function InstalledUsage({ onUnavailable, onBasic }: { onUnavailable: () => void; onBasic: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) {
      frame.current?.contentWindow?.focus();
      return;
    }
    const timeout = setTimeout(onUnavailable, 15000);
    return () => clearTimeout(timeout);
  }, [onUnavailable, ready]);
  useEffect(() => {
    const timer = setInterval(() => {
      const win = frame.current?.contentWindow;
      if (!win) return;
      try {
        const hash = win.location.hash;
        if (ready && !/^#\/usage\/?(?:[?#]|$)/.test(hash)) {
          close();
        } else if (!ready && win.document.querySelector("[data-app-modal]")) {
          setReady(true);
        }
      } catch {
        /* A sign-in page may temporarily have a different origin. */
      }
    }, 200);
    return () => clearInterval(timer);
  }, [ready]);
  useEffect(
    () => () => {
      void loadPreferences().catch(() => {});
    },
    [],
  );
  return (
    <>
      {!ready && (
        <div className="flex items-center gap-4 text-sm">
          <span role="status">Opening T3 Code usage…</span>
          <button className="text-[var(--accent)]" onClick={onBasic}>
            Back to vi3code
          </button>
          <button className="vi-tool" title="Close usage" onClick={close}>
            <X size={16} />
          </button>
        </div>
      )}
      <iframe
        ref={frame}
        src="/t3-settings.html#/usage"
        title="T3 Code usage"
        className="absolute inset-0 w-full h-full border-none"
        style={{ visibility: ready ? "visible" : "hidden" }}
        onError={onUnavailable}
      />
    </>
  );
}

const metrics: Metric[] = ["Cost", "Tokens", "Limits"];
const periods = [1, 7, 30, 90];
const storageKey = "vi3code:usage-report";
function lastView() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    if (metrics.includes(value.metric) && periods.includes(value.days))
      return { metric: value.metric as Metric, days: value.days as number };
  } catch {
    /* Preferences are optional. */
  }
  return { metric: "Cost" as Metric, days: 30 };
}

function Limits({ providers, now }: { providers: readonly UsageProvider[]; now: number }) {
  const used = !!useDevicePreferences().usageLimitsShowUsed;
  if (!providers.length) return <p>No provider limits reported.</p>;
  return (
    <>
      {providers.map((p) => (
        <section className="ur-limits" key={p.instanceId}>
          <h3>
            <ProviderGlyph providerId={p.instanceId} driverKind={p.driver} label={p.label} />
            {p.label}
          </h3>
          {p.notice && <p>{p.notice}</p>}
          {orderedWindows(Array.isArray(p?.windows) ? p.windows : []).map((w) => {
            const stats = usageMetrics(w, now, used);
            const difference = (stats.percent - (stats.pace ?? stats.percent)) * (used ? 1 : -1);
            const Pace = Math.abs(difference) < 2 ? Gauge : difference > 0 ? ArrowUpRight : ArrowDownRight;
            const title =
              stats.pace === null ? undefined : "Even pace · " + stats.pace + "% " + (used ? "used" : "left");
            return (
              <div className="ur-limit" key={w.id} title={title}>
                <div>
                  <span>{w.label}</span>
                  <div>
                    <strong>{stats.percent}%</strong> {used ? "used" : "left"}{" "}
                    {stats.pace !== null && <Pace size={15} aria-label={title} />}
                  </div>
                </div>
                <div className="ur-gauge" style={{ color: providerColor(p.driver) }}>
                  <UsageTrack stats={stats} />
                  {stats.leftMs !== null && (
                    <span className="ur-reset" title={"Resets " + new Date(w.resetsAt!).toLocaleString()}>
                      <RotateCw size={11} />
                      {resetLabel(stats.leftMs)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      ))}
    </>
  );
}

function UsageOverview({ backend, providers, openInstalled }: Props & { openInstalled?: () => void }) {
  const [{ metric, days }, setView] = useState(lastView);
  const [filter, setFilter] = useState("");
  const [summary, setSummary] = useState<UsageSummary>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(Date.now);
  const scroller = useRef<HTMLDivElement>(null);
  const limitsRefreshGen = useRef(0);
  const mountedRef = useRef(true);
  const limits = metric === "Limits";
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      limitsRefreshGen.current += 1;
    };
  }, []);
  useEffect(() => {
    limitsRefreshGen.current += 1;
  }, [limits, backend]);
  useEffect(() => {
    setSummary(undefined);
    setFilter("");
  }, [backend]);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ metric, days }));
    } catch {
      /* Storage is optional. */
    }
    scroller.current?.scrollTo(0, 0);
  }, [metric, days]);
  useEffect(() => {
    if (!limits) return;
    setNow(Date.now());
    const timer = setInterval(() => {
      if (!document.hidden) setNow(Date.now());
    }, 15000);
    return () => clearInterval(timer);
  }, [limits]);
  useEffect(() => {
    let current = true;
    setError("");
    setBusy(false);
    if (limits) return;
    if (!backend?.getUsageSummary) {
      setError("Connect to a T3 environment to see usage.");
      return;
    }
    setBusy(true);
    void backend
      .getUsageSummary(days)
      .then((result) => {
        if (current) setSummary(result);
      })
      .catch(() => {
        if (current) setError("Could not load usage. Check access in T3 Code and refresh.");
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [backend, days, limits, revision]);
  function chooseMetric(next: Metric) {
    if (limits !== (next === "Limits")) {
      setFilter("");
      setError("");
    }
    setView({ metric: next, days });
  }
  function choosePeriod(next: number) {
    if (days === next) return;
    setSummary(undefined);
    setView({ metric, days: next });
  }
  async function refresh() {
    if (busy) return;
    if (!limits) {
      setRevision((v) => v + 1);
      return;
    }
    const gen = ++limitsRefreshGen.current;
    setBusy(true);
    setError("");
    try {
      await backend?.refreshUsage?.(true);
      if (mountedRef.current && limitsRefreshGen.current === gen) setNow(Date.now());
    } catch {
      if (mountedRef.current && limitsRefreshGen.current === gen) setError("Could not refresh limits.");
    } finally {
      if (mountedRef.current && limitsRefreshGen.current === gen) setBusy(false);
    }
  }
  const summaryBuckets = useMemo(
    () => (Array.isArray(summary?.buckets) ? summary.buckets : []),
    [summary],
  );
  const names = limits
    ? providers.map((p) => [p.instanceId, p.label])
    : Array.from(new Set(summaryBuckets.map((b) => b.provider))).map((id) => [id, providerName(id)]);
  const selected = names.some(([id]) => id === filter) ? filter : "";
  const excluded = useMemo(
    () => new Set(selected ? summaryBuckets.map((b) => b.provider).filter((id) => id !== selected) : []),
    [summaryBuckets, selected],
  );
  const label = backend?.mode === "demo" ? "Sandbox · sample data" : (backend?.label ?? "Disconnected");
  return (
    <div
      className="ur-shell"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLSelectElement || e.metaKey || e.altKey) return;
        const key = e.key?.toLowerCase() ?? "";
        const index = ["c", "t", "l"].indexOf(key);
        if (e.ctrlKey && e.shiftKey && /^Digit[1-4]$/.test(e.code) && !limits)
          choosePeriod(periods[Number(e.code.at(-1)) - 1]);
        else if (e.ctrlKey) return;
        else if (index >= 0) chooseMetric(metrics[index]);
        else if (key === "r") void refresh();
        else if (key === "j" || key === "k")
          scroller.current?.scrollBy({ top: (key === "j" ? 1 : -1) * 100, behavior: "smooth" });
        else return;
        e.preventDefault();
      }}
    >
      <header>
        <div className="ur-filters">
          <b>Usage</b>
          <span>/</span>
          {openInstalled ? (
            <label className="ur-select" title={label}>
              <select
                aria-label="Usage environment"
                value="local"
                onChange={(e) => {
                  if (e.target.value === "all") openInstalled();
                }}
              >
                <option value="local">{label}</option>
                <option value="all">All environments in T3 Code…</option>
              </select>
              <ChevronDown size={12} />
            </label>
          ) : (
            <b title={label}>{label}</b>
          )}
          <span>/</span>
          <label className="ur-select">
            <select
              aria-label="Usage provider"
              value={selected}
              onChange={(e) => {
                setFilter(e.target.value);
                e.target.closest<HTMLElement>(".ur-shell")?.focus();
              }}
            >
              <option value="">All providers</option>
              {names.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <ChevronDown size={12} />
          </label>
        </div>
        <div className="ur-actions">
          {!limits && (
            <div className="ur-toggle" aria-label="Period" role="group">
              {periods.map((d, i) => (
                <button
                  key={d}
                  title={"Ctrl+Shift+" + (i + 1)}
                  aria-pressed={days === d}
                  onClick={() => choosePeriod(d)}
                >
                  {d === 1 ? "Past 24h" : d + " days"}
                </button>
              ))}
            </div>
          )}
          <div className="ur-toggle" aria-label="Metric" role="group">
            {metrics.map((m) => (
              <button
                key={m}
                title={m + " (" + m[0] + ")"}
                aria-pressed={metric === m}
                onClick={() => chooseMetric(m)}
              >
                {m}
              </button>
            ))}
          </div>
          <button
            className="vi-tool"
            title="Refresh usage (R)"
            aria-label="Refresh usage"
            disabled={busy || (limits ? !backend?.refreshUsage : !backend?.getUsageSummary)}
            onClick={() => void refresh()}
          >
            <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
          </button>
          <button className="vi-tool" title="Close usage (Esc)" aria-label="Close usage" onClick={close}>
            <X size={16} />
          </button>
        </div>
      </header>
      <div className="ur-scroll" ref={scroller}>
        <div className="ur-content">
          {error && <p role="alert">{error}</p>}
          {limits ? (
            <Limits providers={providers.filter((p) => !selected || p.instanceId === selected)} now={now} />
          ) : summary ? (
            <>
              {!!summary.accessRequests?.length && (
                <p>
                  Some providers need usage access in T3 Code.{" "}
                  {openInstalled && (
                    <button className="text-[var(--accent)]" onClick={openInstalled}>
                      Manage access
                    </button>
                  )}
                </p>
              )}
              {summary.sources?.some((s) => s.status === "failed" || s.status === "partial") && (
                <p>Some usage sources are incomplete.</p>
              )}
              <UsageDashboard
                summary={summary}
                hidden={excluded}
                measure={metric === "Cost" ? "usd" : "tokens"}
              />
            </>
          ) : (
            !error && <p role="status">Loading usage…</p>
          )}
        </div>
      </div>
    </div>
  );
}
