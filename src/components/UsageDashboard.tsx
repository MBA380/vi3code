import { useId, useMemo, useState } from "react";
import { Info } from "lucide-react";
import { usageReport, type Amounts, type Measure, type ReportData } from "../protocol/usageReport";
import type { UsageSummary } from "../protocol/usage";
import { ProviderGlyph } from "./ProviderGlyph";

const colors: Record<string, string> = {
  antigravity: "color-mix(in srgb,var(--purple) 50%,#555bc1)",
  codex: "var(--text-primary)",
  claude: "var(--amber)",
  claudeAgent: "var(--amber)",
  cursor: "var(--cyan)",
  opencode: "var(--green)",
  pi: "var(--red)",
  grok: "var(--accent)",
};
export const providerColor = (id: string) => colors[id] ?? "var(--accent)";
export const providerName = (id: string) =>
  !id
    ? "Unknown"
    : (({ opencode: "OpenCode", claude: "Claude", claudeAgent: "Claude" })[id] ??
        id.charAt(0).toUpperCase() + id.slice(1));
const cash = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
const fmt = (key: Measure, value: number) => (key === "usd" ? cash.format(value) : compact.format(value));
const full = (key: Measure, value: number) =>
  key === "usd"
    ? "$" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })
    : value.toLocaleString();
const share = (v: number, total: number) =>
  !total ? "—" : v > 0 && v / total < 0.001 ? "<0.1%" : ((v * 100) / total).toFixed(1) + "%";
const amount = (row: Amounts, key: Measure) =>
  key === "usd" && !row.priced && row.unpriced ? "Unpriced" : fmt(key, row[key]);
function periodLabel(key: string, long = false) {
  if (key.includes("T"))
    return new Date(key).toLocaleString(undefined, {
      hour: "numeric",
      minute: "2-digit",
      ...(long ? { month: "short", day: "numeric", timeZoneName: "short" } : {}),
    });
  return new Date(key + "T12:00:00").toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(long ? { year: "numeric" } : {}),
  });
}

function axisStep(max: number) {
  if (max <= 0) return 0.25;
  const scale = 10 ** Math.floor(Math.log10(max / 4));
  return [1, 2, 2.5, 5, 10].find((n) => n * scale >= max / 4)! * scale;
}

// A horizontal tangent at each change of direction keeps the curve inside its samples.
function curve(values: number[], ceiling: number) {
  const y = values.map((value) => 100 - (100 * value) / ceiling);
  const dx = 600 / (y.length - 1);
  const slopes = y.map((v, i) => {
    const left = v - y[i - 1],
      right = y[i + 1] - v;
    return left * right > 0 ? (2 * left * right) / (left + right) : 0;
  });
  return y
    .slice(1)
    .reduce(
      (path, v, i) =>
        path +
        " C" +
        (i + 1 / 3) * dx +
        " " +
        (y[i] + slopes[i] / 3) +
        " " +
        (i + 2 / 3) * dx +
        " " +
        (v - slopes[i + 1] / 3) +
        " " +
        (i + 1) * dx +
        " " +
        v,
      "M0 " + y[0],
    );
}

function ProviderChart({
  data,
  measure,
  ids,
  hourly,
}: {
  data: ReportData;
  measure: Measure;
  ids: string[];
  hourly: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const { periods } = data;
  const last = periods.length - 1;
  const series = ids.map((id) => ({ id, values: periods.map((p) => p.series.get(id)?.[measure] ?? 0) }));
  const max = Math.max(0, ...series.flatMap((s) => s.values));
  if (last < 1 || !Number.isFinite(max) || max <= 0) return null;
  const step = axisStep(max);
  const ticks = Math.max(3, Math.ceil(max / step));
  const ceiling = step * ticks;
  const label = (hourly ? "Hourly" : "Daily") + (measure === "usd" ? " cost" : " processed tokens");
  const point = hover === null ? null : periods[hover];
  return (
    <section className="ur-chart">
      <h3>{label}</h3>
      <div
        className="ur-plot"
        role="group"
        aria-label={label + ". Use left and right arrows to inspect a period."}
        tabIndex={0}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.min(last, Math.round(((e.clientX - rect.left) * last) / rect.width))));
        }}
        onPointerLeave={() => setHover(null)}
        onBlur={() => setHover(null)}
        onFocus={() => setHover((h) => h ?? last)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            setHover((i) => Math.max(0, Math.min(last, (i ?? last) + (e.key === "ArrowLeft" ? -1 : 1))));
          }
        }}
      >
        {Array.from({ length: ticks + 1 }, (_, i) => (
          <div className="ur-gridline" key={i} style={{ bottom: (100 * i) / ticks + "%" }}>
            <span>
              {i === 0
                ? "0"
                : measure === "usd" && step < 0.01
                  ? full(measure, i * step)
                  : fmt(measure, i * step)}
            </span>
          </div>
        ))}
        <svg viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true">
          {series.map(({ id, values }) => {
            const d = curve(values, ceiling);
            return (
              <g key={id} color={providerColor(id)}>
                <path d={d + " L600 100 L0 100 Z"} fill="currentColor" opacity=".13" />
                <path
                  d={d}
                  stroke="currentColor"
                  strokeWidth="1.8"
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
        </svg>
        <div className="ur-dates">
          {[0, Math.floor(last / 2), last].map((i) => (
            <span key={i}>{periodLabel(periods[i].key)}</span>
          ))}
        </div>
        {point && hover !== null && (
          <div className="ur-cross" style={{ left: (hover * 100) / last + "%" }}>
            {series.map((s) => (
              <i
                key={s.id}
                style={{ background: providerColor(s.id), bottom: (s.values[hover] * 100) / ceiling + "%" }}
              />
            ))}
            <div className="ur-tooltip" role="status" style={hover > last / 2 ? { right: 9 } : { left: 9 }}>
              <strong>{periodLabel(point.key, true)}</strong>
              {series.map((s) => (
                <div key={s.id}>
                  <span style={{ color: providerColor(s.id) }}>{providerName(s.id)}</span>
                  {measure === "usd" && point.series.get(s.id)?.unpriced && !point.series.get(s.id)?.priced
                    ? "Unpriced"
                    : full(measure, s.values[hover])}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function ShareBar({
  label,
  parts,
  measure,
  premium,
}: {
  label: string;
  parts: [string, number][];
  measure: Measure;
  premium?: number;
}) {
  const segments = parts
    .map(([name, value], i) => ({
      name,
      value,
      color: "color-mix(in srgb, var(--text-primary) " + [60, 32, 75, 100, 45][i] + "%,var(--bg-panel))",
    }))
    .filter((s) => s.value > 0);
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  if (!total) return null;
  return (
    <section>
      <h3>
        {label}
        {!!premium && <small>Premium {cash.format(premium)}</small>}
      </h3>
      <div className="ur-strip">
        {segments.map((s) => (
          <span
            key={s.name}
            title={s.name + " · " + share(s.value, total)}
            style={{ background: s.color, flex: s.value }}
          />
        ))}
      </div>
      <div className="ur-legend">
        {segments.map((s) => (
          <span key={s.name} title={full(measure, s.value) + " · " + share(s.value, total)}>
            <i style={{ background: s.color }} />
            {s.name} <b>{fmt(measure, s.value)}</b>
          </span>
        ))}
      </div>
    </section>
  );
}

function Breakdown({ measure, data, hourly }: { measure: Measure; data: ReportData; hourly: boolean }) {
  const [time, setTime] = useState(false);
  const rows = time
    ? [...data.periods]
        .reverse()
        .map((p) => ({ ...p, label: periodLabel(p.key, true), id: p.key, provider: "" }))
    : [...data.models]
        .sort((a, b) => b[measure] - a[measure] || b.tokens - a.tokens)
        .map((m) => ({ ...m, label: m.model, id: m.provider + ":" + m.model }));
  const max = Math.max(...rows.map((r) => r[measure]));
  const segment = hourly ? "Hour" : "Day";
  return (
    <section className="ur-breakdown">
      <h3>
        Breakdown{" "}
        <span className="ur-toggle">
          {["Model", segment].map((v, i) => (
            <button key={v} aria-pressed={time === !!i} onClick={() => setTime(!!i)}>
              {v}
            </button>
          ))}
        </span>
      </h3>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>{time ? segment : "Model"}</th>
            <th>Cost</th>
            <th>Share</th>
            <th>Tokens</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id}>
              <td>{i + 1}</td>
              <td title={r.label}>
                <div>
                  {r.provider && <ProviderGlyph providerId={r.provider} size={15} />}
                  <span>{r.label}</span>
                </div>
                {max > 0 && (
                  <i
                    style={{
                      width: "min(" + (192 * r[measure]) / max + "px," + (100 * r[measure]) / max + "%)",
                      background: providerColor(r.provider),
                    }}
                  />
                )}
              </td>
              <td title={r.unpriced ? "Some usage lacks pricing" : full("usd", r.usd)}>{amount(r, "usd")}</td>
              <td>
                {measure === "usd" && r.unpriced && !r.priced ? "—" : share(r[measure], data.total[measure])}
              </td>
              <td title={full("tokens", r.tokens)}>{fmt("tokens", r.tokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function UsageDashboard({
  summary,
  hidden,
  measure,
}: {
  summary: UsageSummary;
  hidden: ReadonlySet<string>;
  measure: Measure;
}) {
  const data = useMemo(() => usageReport(summary, hidden), [summary, hidden]);
  const { total, cost, providers, sessions, sessionCount } = data;
  const ids = [...providers.keys()].sort((a, b) => providers.get(b)![measure] - providers.get(a)![measure]);
  const hourly = !!summary?.range?.sinceTime;
  const tokens = measure === "tokens";
  const stats = [
    ["Processed tokens", total.tokens],
    ["Cached input", total.cached],
    ["Uncached input", total.input],
    ...(total.written ? [["Cache writes", total.written] as const] : []),
    ["Output", total.output],
  ] as const;
  const unsplit = total.usd - cost.input - cost.read - cost.write - cost.output;
  const titleId = useId();
  if (!ids.length) return <p>No usage reported for this selection.</p>;
  return (
    <>
      <div className="ur-top">
        <section aria-labelledby={titleId}>
          <h2
            id={titleId}
            title={measure === "usd" && !total.priced ? "Pricing unavailable" : full(measure, total[measure])}
          >
            {amount(total, measure)}
          </h2>
          <p>
            {sessionCount !== null &&
              sessionCount.toLocaleString() + " session" + (sessionCount === 1 ? "" : "s")}
            {!tokens && data.source && (
              <span title="API estimates use model rates and can differ from subscription charges.">
                {sessionCount !== null ? " · " : ""}
                {data.source} <Info size={12} />
              </span>
            )}
          </p>
          {ids.map((id) => {
            const row = providers.get(id)!;
            const count = sessions.get(id);
            return (
              <div className="ur-provider" key={id}>
                <div>
                  <i style={{ background: providerColor(id) }} />
                  <ProviderGlyph providerId={id} />
                  {providerName(id)}
                  {count != null && (
                    <small>
                      {count} {count === 1 ? "session" : "sessions"}
                    </small>
                  )}
                  <b>{amount(row, measure)}</b>
                </div>
                <p>
                  {share(row[measure], total[measure])} of {tokens ? "tokens" : "cost"} ·{" "}
                  {tokens ? amount(row, "usd") : amount(row, "tokens") + " tokens"}
                </p>
              </div>
            );
          })}
        </section>
        <ProviderChart data={data} ids={ids} hourly={hourly} measure={measure} />
      </div>
      <section>
        <h3>Totals</h3>
        <dl>
          {stats.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd title={full("tokens", value)}>{compact.format(value)}</dd>
            </div>
          ))}
          <div>
            <dt>Cache savings</dt>
            <dd>
              {data.savingsStatus === "unavailable"
                ? "Unavailable"
                : cash.format(cost.savings) + (data.savingsStatus === "partial" ? " (partial)" : "")}
            </dd>
          </div>
        </dl>
      </section>
      <div className="ur-bars">
        {tokens ? (
          <ShareBar
            label="Tokens by type"
            measure={measure}
            parts={[
              ["Input", total.input],
              ["Cache read", total.cached],
              ["Cache write", total.written],
              [total.thinking ? "Other output" : "Output", total.output - total.thinking],
              ["Thinking", total.thinking],
            ]}
          />
        ) : (
          <>
            <ShareBar
              label="Cost by type"
              measure={measure}
              parts={[
                ["Input", cost.input],
                ["Cache read", cost.read],
                ["Cache write", cost.write],
                ["Output", cost.output],
                ["Other", unsplit >= 0.005 ? unsplit : 0],
              ]}
            />
            {cost.fast + cost.ultrafast > 0 && (
              <ShareBar
                label="Cost by speed"
                measure={measure}
                premium={cost.premium}
                parts={[
                  ["Standard", total.usd - cost.fast - cost.ultrafast],
                  ["Fast", cost.fast],
                  ["Ultrafast", cost.ultrafast],
                ]}
              />
            )}
          </>
        )}
      </div>
      <Breakdown data={data} measure={measure} hourly={hourly} />
      {total.unpriced && <p>Cost excludes records with unknown pricing.</p>}
    </>
  );
}
