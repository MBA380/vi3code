import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import type { BackendAdapter } from "../protocol/types";
import { orderedWindows, usageByModel, type UsageProvider, type UsageSummary } from "../protocol/usage";
import { loadPreferences, useDevicePreferences } from "../state/preferences";
import { workspaceStore } from "../state/store";
import { UsageBar } from "./UsageIndicator";

interface Props {
  backend: BackendAdapter | null;
  providers: readonly UsageProvider[];
}
const close = () => workspaceStore.setActiveModal(null);

export function UsageReport({ backend, providers }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [fallback, setFallback] = useState(false);
  const unavailable = useCallback(() => {
    setFallback(true);
    workspaceStore.pushToast("T3 Code usage did not open. Showing this environment’s usage.", "warning");
  }, []);
  const native =
    !!import.meta.env.VI3_SETTINGS && !!window.desktopBridge && backend?.mode === "desktop" && !fallback;
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label="Usage"
      className={native ? "vi-native-usage" : "vi-settings vi-usage-report"}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      {native ? (
        <InstalledUsage onUnavailable={unavailable} onBasic={() => setFallback(true)} />
      ) : (
        <UsageOverview backend={backend} providers={providers} />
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
            Use basic view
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

type Metric = "Cost" | "Tokens" | "Limits";
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });
const number = (n: number) => n.toLocaleString();

// Remote, development and sandbox sessions can only query the connected environment.
function UsageOverview({ backend, providers }: Props) {
  const [metric, setMetric] = useState<Metric>("Limits");
  const [days, setDays] = useState(7);
  const [filter, setFilter] = useState("");
  const [summary, setSummary] = useState<UsageSummary>();
  const [error, setError] = useState("");
  const [refreshId, setRefreshId] = useState(0);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const { usageLimitsShowUsed } = useDevicePreferences();
  const limits = metric === "Limits";
  useEffect(() => {
    if (!limits) return;
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [limits]);
  useEffect(() => {
    if (limits) return;
    let current = true;
    setSummary(undefined);
    setError("");
    if (!backend?.getUsageSummary) {
      setError("Connect to a T3 environment to see usage.");
      return;
    }
    void backend
      .getUsageSummary(days)
      .then((result) => {
        if (current) setSummary(result);
      })
      .catch(() => {
        if (current) setError("Could not load usage from the server. Check usage access and try again.");
      });
    return () => {
      current = false;
    };
  }, [backend, days, limits, refreshId]);
  const refresh = async () => {
    if (!limits) {
      setRefreshId((n) => n + 1);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await backend?.refreshUsage?.(true);
      setNow(Date.now());
    } catch {
      setError("Could not refresh limits.");
    } finally {
      setBusy(false);
    }
  };
  const names = limits
    ? providers.map((p) => [p.instanceId, p.label])
    : Array.from(new Set(summary?.buckets.map((b) => b.provider))).map((id) => [id, id]);
  const visible = providers.filter((p) => !filter || p.instanceId === filter);
  return (
    <div className="h-full flex flex-col">
      <header className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-[var(--border)]">
        <h2 className="font-medium">Usage</h2>
        <span className="text-xs text-[var(--text-muted)]">
          {backend?.mode === "demo" ? "Sandbox · sample data" : backend?.label}
        </span>
        <select
          aria-label="Usage provider"
          className="bg-[var(--bg-elevated)] p-1 rounded-md"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">All providers</option>
          {names.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <div className="flex ml-auto gap-1 p-1 rounded-lg bg-[var(--bg-app)]">
          {(["Cost", "Tokens", "Limits"] as const).map((m) => (
            <button
              key={m}
              aria-pressed={metric === m}
              className="py-1 px-3 rounded-md aria-pressed:bg-[var(--bg-active)]"
              onClick={() => {
                if ((m === "Limits") !== limits) {
                  setFilter("");
                  setError("");
                  setNow(Date.now());
                }
                setMetric(m);
              }}
            >
              {m}
            </button>
          ))}
        </div>
        <button
          title="Refresh usage"
          className="vi-tool"
          disabled={busy || (limits ? !backend?.refreshUsage : !error && !summary)}
          onClick={() => void refresh()}
        >
          <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
        </button>
        <button className="vi-tool" title="Close usage" onClick={close}>
          <X size={16} />
        </button>
      </header>
      <div className="overflow-y-auto overscroll-contain px-5 py-6">
        <div className="mx-auto max-w-3xl space-y-5">
          {error && <p role="alert">{error}</p>}
          {limits ? (
            visible.length ? (
              visible.map((p) => (
                <section key={p.instanceId} className="space-y-3">
                  <h3>{p.label}</h3>
                  {p.notice && <p>{p.notice}</p>}
                  {orderedWindows(p.windows).map((w) => (
                    <UsageBar key={w.id} quota={w} used={!!usageLimitsShowUsed} now={now} />
                  ))}
                </section>
              ))
            ) : (
              <p>No provider limits reported.</p>
            )
          ) : (
            <>
              <select
                className="bg-[var(--bg-elevated)] p-2 rounded-lg"
                aria-label="Usage period"
                value={days}
                onChange={(e) => {
                  setFilter("");
                  setDays(Number(e.target.value));
                }}
              >
                {[1, 7, 30, 90].map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "Today" : "Last " + n + " days"}
                  </option>
                ))}
              </select>
              {summary ? (
                <Summary metric={metric} filter={filter} summary={summary} />
              ) : (
                !error && <p role="status">Loading usage…</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Summary({ summary, filter, metric }: { summary: UsageSummary; filter: string; metric: Metric }) {
  const key = metric === "Cost" ? "usd" : "tokens";
  const rows = usageByModel(summary, filter).sort((a, b) => b[key] - a[key]);
  const format = key === "usd" ? (n: number) => usd.format(n) : number;
  const total = rows.reduce((sum, row) => sum + row[key], 0);
  return (
    <>
      {!!summary.accessRequests?.length && <p>Some providers need usage access in T3 Code.</p>}
      {summary.sources?.some((s) => s.status === "failed" || s.status === "partial") && (
        <p>Some usage sources are incomplete.</p>
      )}
      {rows.some((r) => r.unpriced) && <p>Cost excludes records with unknown pricing.</p>}
      {rows.length ? (
        <>
          <h2 className="text-3xl tabular-nums">
            {format(total)} {key === "tokens" ? "tokens" : "total cost"}
          </h2>
          {rows.map((r) => (
            <div className="space-y-2" key={r.provider + ":" + r.model}>
              <div className="flex items-center gap-2">
                <span className="text-[var(--text-muted)]">{r.provider}</span>
                <span className="truncate">{r.model}</span>
                <strong className="ml-auto">{format(r[key])}</strong>
              </div>
              <div className="h-2 rounded-full bg-[var(--bg-hover)]">
                <div
                  className="bg-[var(--accent)] rounded-full h-full"
                  style={{ width: (total > 0 ? (100 * r[key]) / total : 0) + "%" }}
                />
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                {number(r.input)} input ({number(r.cached)} cached) · {number(r.output)} output ·{" "}
                {key === "tokens" ? usd.format(r.usd) : number(r.tokens) + " tokens"}
              </p>
            </div>
          ))}
        </>
      ) : (
        <p>No usage reported for this period.</p>
      )}
    </>
  );
}
