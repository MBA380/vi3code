import { useDevicePreferences, updatePreferences } from "../state/preferences";
import React, { useEffect, useRef, useState } from "react";
import { ChartNoAxesCombined, ChevronRight, ChevronUp, Gauge, RefreshCw, X } from "lucide-react";
import type { BackendAdapter, ServerConfigSnapshot, ThreadShell } from "../protocol/types";
import { pickWindow, resetLabel, usageMetrics, type UsageWindow, orderedWindows } from "../protocol/usage";
import { workspaceStore } from "../state/store";
import { ProviderGlyph } from "./ProviderGlyph";

interface Preferences {
  pinned: string;
  windows: Record<string, string>;
  used: boolean;
}

function readPreferences(key: string): Preferences {
  const defaults = { pinned: "", windows: {}, used: false };
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "null");
    return {
      pinned: typeof data?.pinned === "string" ? data.pinned : "",
      windows: data?.windows && typeof data.windows === "object" ? data.windows : {},
      used: data?.used === true,
    };
  } catch {
    return defaults;
  }
}

function windowName(w: UsageWindow) {
  if (/^session$/i.test(w.label)) return "5h";
  if (/^weekly$/i.test(w.label)) return "Weekly";
  return w.label.replace(/ session$/i, " 5h");
}

export function UsageTrack({ stats }: { stats: ReturnType<typeof usageMetrics> }) {
  return (
    <span className="vi-quota-track" aria-hidden="true">
      <span className="vi-quota-fill" style={{ width: stats.percent + "%" }} />
      {stats.pace !== null && (
        <span className="vi-quota-pace" style={{ left: `clamp(3px, ${stats.pace}%, calc(100% - 3px))` }} />
      )}
    </span>
  );
}

function UsageBar({ quota, now, used }: { quota: UsageWindow; now: number; used: boolean }) {
  const stats = usageMetrics(quota, now, used);
  const reset = stats.leftMs !== null ? resetLabel(stats.leftMs) : null;
  const unit = used ? "used" : "left";
  return (
    <div className="vi-quota-detail">
      <div className="flex justify-between gap-2 items-baseline">
        <span className="truncate" title={quota.label}>
          {windowName(quota)}
        </span>
        <strong className="shrink-0 text-sm tabular-nums">
          {stats.percent}% {unit}
        </strong>
      </div>
      <UsageTrack stats={stats} />
      {(stats.pace !== null || reset) && (
        <div className="flex flex-wrap justify-between gap-x-2 text-xs text-[var(--text-secondary)]">
          {stats.pace !== null && (
            <span title="The white line marks even usage over the full window">
              Even pace · {stats.pace}% {unit}
            </span>
          )}
          {reset && (
            <span className="ml-auto" title={new Date(quota.resetsAt!).toLocaleString()}>
              Resets {reset === "now" ? "now" : "in " + reset}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function UsageIndicator({
  backend,
  config,
  thread,
  open,
  storageKey,
}: {
  backend: BackendAdapter | null;
  config: ServerConfigSnapshot | null;
  thread: ThreadShell | null;
  open: boolean;
  storageKey: string;
}) {
  const [prefs, setPrefs] = useState(() => readPreferences(storageKey));
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const { usageLimitsShowUsed } = useDevicePreferences();
  useEffect(() => {
    if (usageLimitsShowUsed !== undefined) {
      setPrefs((value) => {
        const next = { ...value, used: usageLimitsShowUsed };
        prefsRef.current = next;
        return next;
      });
    }
  }, [usageLimitsShowUsed]);
  const live = React.useSyncExternalStore(
    workspaceStore.subscribe,
    () => workspaceStore.getState().liveUsage,
  );
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const refreshing = useRef(false);
  const refreshGenRef = useRef(0);
  const mountedRef = useRef(true);
  const dialog = useRef<HTMLDialogElement>(null);
  const hasConfig = Boolean(config);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      refreshGenRef.current += 1;
    };
  }, []);

  useEffect(() => {
    refreshGenRef.current += 1;
    refreshing.current = false;
  }, [backend]);

  function save(patch: Partial<Preferences>) {
    const value = { ...prefsRef.current, ...patch };
    prefsRef.current = value;
    setPrefs(value);
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      workspaceStore.pushToast("Usage preferences could not be saved", "warning");
    }
    if (patch.used !== undefined)
      void updatePreferences({ usageLimitsShowUsed: patch.used }).catch(() =>
        workspaceStore.pushToast("Could not sync display mode with T3 Code", "warning"),
      );
  }

  const refresh = React.useCallback(
    async (fresh: boolean) => {
      if (!backend?.refreshUsage || refreshing.current) return;
      const gen = ++refreshGenRef.current;
      refreshing.current = true;
      if (fresh) setBusy(true);
      try {
        await backend.refreshUsage(fresh);
        if (mountedRef.current && refreshGenRef.current === gen) setFailed(false);
      } catch {
        if (mountedRef.current && refreshGenRef.current === gen) setFailed(true);
      } finally {
        if (refreshGenRef.current === gen) {
          refreshing.current = false;
          if (mountedRef.current) setBusy(false);
        }
      }
    },
    [backend],
  );

  useEffect(() => {
    // Wait for the environment ID before opening the stream, so a successful
    // getConfig does not start two subscriptions. Allow a slow config to recover.
    let unsubscribe: (() => void) | undefined;
    const subscribe = () => {
      unsubscribe = backend?.subscribeUsage?.((providers) => {
        workspaceStore.setLiveUsage(providers);
        setFailed(false);
        setNow(Date.now());
      });
    };
    const start = setTimeout(subscribe, hasConfig ? 0 : 1500);
    const update = () => {
      if (!document.hidden) {
        setNow(Date.now());
        void refresh(false);
      }
    };
    const initial = setTimeout(update, 750);
    const poll = setInterval(update, 300000);
    const tick = setInterval(() => {
      if (!document.hidden) setNow(Date.now());
    }, 15000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(start);
      unsubscribe?.();
      clearTimeout(initial);
      clearInterval(poll);
      clearInterval(tick);
      document.removeEventListener("visibilitychange", update);
    };
  }, [backend, hasConfig, refresh]);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
      setNow(Date.now());
      el.scrollTo(0, 0);
      el.querySelector<HTMLButtonElement>("[data-full-usage]")?.focus({ preventScroll: true });
    } else if (el.open) {
      el.close();
    }
    return () => {
      if (el.open) el.close();
    };
  }, [open]);

  const providers = live ?? config?.usageProviders ?? [];
  const activeId =
    thread?.modelSelection?.instanceId ?? thread?.providerInstanceId ?? thread?.modelSelection?.provider;
  const active =
    providers.find((p) => p.instanceId === activeId) ?? providers.find((p) => p.driver === activeId);
  const provider = prefs.pinned
    ? providers.find((p) => p.instanceId === prefs.pinned)
    : activeId
      ? active
      : (providers.find((p) => Array.isArray(p?.windows) && p.windows.length > 0) ?? providers[0]);
  const providerWindows = Array.isArray(provider?.windows) ? provider.windows : [];
  const preferred = provider ? prefs.windows[provider.instanceId] : undefined;
  const window = provider && pickWindow(providerWindows, preferred);
  const stats = window && usageMetrics(window, now, prefs.used);
  const reset = stats && stats.leftMs !== null ? resetLabel(stats.leftMs) : null;
  const amount = stats ? `${stats.percent}% ${prefs.used ? "used" : "left"}` : "Unavailable";
  const notice = failed
    ? "Could not refresh usage."
    : (provider?.notice ??
      (!provider && (config || live) ? "No usage available. Choose another provider." : null));
  const details = [
    provider?.label,
    window && windowName(window),
    amount,
    stats && stats.pace !== null && `Even pace ${stats.pace}% ${prefs.used ? "used" : "left"}`,
    reset && `Resets ${reset === "now" ? "now" : "in " + reset}`,
    notice,
  ]
    .filter(Boolean)
    .join(" · ");
  const close = () => workspaceStore.setActiveModal(null);

  // Refresh once as a reported reset passes, without assuming a new balance.
  const expired = providerWindows
    .filter((w) => w.resetsAt && Date.parse(w.resetsAt) <= now)
    .map((w) => w.resetsAt)
    .join();
  useEffect(() => {
    if (expired) void refresh(false);
  }, [expired, provider?.instanceId, refresh]);

  return (
    <>
      <button
        className="vi-quota-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Usage limits. ${details}. Configure with Space u`}
        title={details + " · Space u"}
        onClick={() => workspaceStore.setActiveModal("usage")}
      >
        {provider ? (
          <ProviderGlyph
            providerId={provider.instanceId}
            driverKind={provider.driver}
            label={provider.label}
            size={15}
          />
        ) : (
          <Gauge size={14} />
        )}
        {stats && window ? (
          <>
            <span className="vi-quota-name">{provider?.label}</span>
            <span className="vi-quota-period">{windowName(window)}</span>
            <UsageTrack stats={stats} />
            <span className="text-[var(--text-primary)]">
              {stats.percent}%<span className="vi-quota-unit">{prefs.used ? " used" : " left"}</span>
            </span>
          </>
        ) : (
          <span>Usage</span>
        )}
        {notice && <span className="text-[var(--amber)]">!</span>}
        <ChevronUp size={12} />
      </button>
      <dialog
        ref={dialog}
        aria-label="Usage indicator"
        onCancel={close}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        className="fixed inset-auto right-3 bottom-10 w-[min(360px,calc(100vw-24px))] max-h-[calc(100dvh-52px)] overscroll-contain overflow-y-auto whitespace-normal rounded-2xl bg-[var(--bg-panel)] text-[var(--text-primary)] border border-[var(--border)] shadow-2xl backdrop:bg-transparent font-sans text-[13px]"
      >
        <div className="p-4 space-y-4">
          <div className="flex gap-2 items-center">
            <Gauge size={17} />
            <h2 className="font-semibold text-sm mr-auto">Usage indicator</h2>
            {backend?.refreshUsage && (
              <button
                title="Refresh usage"
                className="vi-tool"
                disabled={busy}
                onClick={() => void refresh(true)}
              >
                <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
              </button>
            )}
            <button title="Close (Esc)" className="vi-tool" onClick={close}>
              <X size={16} />
            </button>
          </div>
          {provider && providerWindows.length > 0 && (
            <section className="space-y-3">
              <h3 className="flex items-center gap-2 font-medium text-[var(--text-secondary)]">
                <ProviderGlyph
                  providerId={provider.instanceId}
                  driverKind={provider.driver}
                  label={provider.label}
                  size={15}
                />
                {provider.label}
              </h3>
              {orderedWindows(providerWindows).map((w) => (
                <UsageBar key={w.id} quota={w} now={now} used={prefs.used} />
              ))}
            </section>
          )}
          <button
            data-full-usage
            className="vi-full-usage"
            onClick={() => workspaceStore.setActiveModal("usage-report")}
          >
            <ChartNoAxesCombined size={16} /> View full usage <kbd className="ml-auto">Space ⇧U</kbd>
            <ChevronRight size={14} />
          </button>
          {notice && (
            <p role="status" className="text-xs text-[var(--amber)]">
              {notice}
            </p>
          )}
          <label className="vi-quota-field">
            Provider
            <select value={prefs.pinned} onChange={(e) => save({ pinned: e.target.value })}>
              <option value="">Follow focused thread</option>
              {prefs.pinned && !provider && (
                <option value={prefs.pinned} disabled>
                  Unavailable provider
                </option>
              )}
              {providers.map((p) => (
                <option key={p.instanceId} value={p.instanceId}>
                  {p.label}
                  {providers.some((other) => other !== p && other.label === p.label) && " · " + p.instanceId}
                </option>
              ))}
            </select>
          </label>
          {provider && (
            <label className="vi-quota-field">
              Bottom bar window
              <select
                value={window?.id === preferred ? preferred : ""}
                onChange={(e) =>
                  save({ windows: { ...prefs.windows, [provider.instanceId]: e.target.value } })
                }
              >
                <option value="">Auto · 5h, then weekly</option>
                {providerWindows.map((w) => (
                  <option key={w.id} value={w.id}>
                    {windowName(w)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex gap-1 rounded-lg bg-[var(--bg-app)] p-1">
            {[false, true].map((used) => (
              <button
                key={String(used)}
                onClick={() => save({ used })}
                aria-pressed={used === prefs.used}
                className="py-1.5 flex-1 text-xs rounded-md aria-pressed:bg-[var(--bg-active)] aria-pressed:text-[var(--text-strong)] text-[var(--text-muted)]"
              >
                {used ? "Used" : "Remaining"}
              </button>
            ))}
          </div>
        </div>
      </dialog>
    </>
  );
}
