"use client";

// Small UI pieces shared by the Skin Ritual and Makeup Collection tabs of /feature-analytics.
// Same look as User Metrics (/analytics/usage): glass cards, Segmented, Kpi, Section.

import { useMemo, useState } from "react";
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer,
} from "recharts";
import { fmtDay, fmtNum, fmtPct, fmtChange, eventLabel, toCSV } from "../lib/featureAnalytics";

export const GL = {
  card: {
    background: "rgba(255,255,255,0.62)", backdropFilter: "blur(20px)", WebkitBackdropFilter: "blur(20px)",
    border: "1.5px solid rgba(255,255,255,0.8)", borderRadius: 18, boxShadow: "0 4px 24px rgba(171,31,16,0.07)",
  },
  h: { fontSize: 13, fontWeight: 800, color: "#7b241c", letterSpacing: "0.08em", textTransform: "uppercase" },
  sub: { fontSize: 12, color: "#9b8b88", marginTop: 2 },
  btnOutline: {
    background: "rgba(255,255,255,0.7)", color: "#ab1f10", border: "1.5px solid rgba(171,31,16,0.3)", borderRadius: 10,
    padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap",
  },
};
// Categorical slots in fixed order (same blue / orange as User Metrics, + aqua; the first three validate all-pairs)
export const C1 = "#2a78d6";
export const C2 = "#eb6834";
export const C3 = "#1baf7a";
const INK = "#1a0a09", INK2 = "#374151", MUTED = "#7b6b6b";
const GOOD = "#15803d", BAD = "#b91c1c";

// ── layout ──
export function Section({ title, sub, right, children }) {
  return (
    <div style={{ ...GL.card, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={GL.h}>{title}</div>
          {sub && <div style={GL.sub}>{sub}</div>}
        </div>
        {right}
      </div>
      {children}
    </div>
  );
}

export function Segmented({ value, onChange, options }) {
  return (
    <div style={{ display: "flex", background: "rgba(171,31,16,0.07)", borderRadius: 10, padding: 3, gap: 3, flexWrap: "wrap" }}>
      {options.map(([k, l]) => (
        <button key={k} onClick={() => onChange(k)} style={{
          border: "none", cursor: "pointer", borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap",
          background: value === k ? "#fff" : "transparent", color: value === k ? "#ab1f10" : "#9b4a42",
          boxShadow: value === k ? "0 2px 8px rgba(171,31,16,0.15)" : "none",
        }}>{l}</button>
      ))}
    </div>
  );
}

// value: number (formatted here) or string. change: fraction vs the previous period, null = no comparison possible.
export function Kpi({ label, value, decimals = 0, sub, change, prevLabel, showChange = true }) {
  const v = typeof value === "number" || value == null ? fmtNum(value, decimals) : value;
  return (
    <div style={{ ...GL.card, padding: "14px 16px", minWidth: 0 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: "0.05em" }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 800, color: INK, margin: "4px 0 2px" }}>{v}</div>
      {showChange && prevLabel && (
        <div style={{ fontSize: 12, color: MUTED, display: "flex", gap: 5, alignItems: "baseline" }}>
          {change == null ? <span>– vs {prevLabel}</span> : (
            <>
              <span style={{ color: change > 0 ? GOOD : change < 0 ? BAD : MUTED, fontWeight: 700 }}>{change > 0 ? "▲" : change < 0 ? "▼" : "•"}</span>
              <span style={{ color: INK2, fontWeight: 600 }}>{fmtChange(change)}</span>
              <span>vs {prevLabel}</span>
            </>
          )}
        </div>
      )}
      {sub && <div style={{ fontSize: 11.5, color: "#9b8b88", marginTop: 3, lineHeight: 1.35 }}>{sub}</div>}
    </div>
  );
}

export const Empty = ({ children = "Nothing in this range yet." }) => (
  <div style={{ fontSize: 13, color: MUTED, padding: "14px 4px" }}>{children}</div>
);

const LegendSwatch = ({ color, label, bar }) => (
  <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
    <span style={{ width: bar ? 10 : 12, height: bar ? 10 : 3, borderRadius: bar ? 3 : 2, background: color }} /> {label}
  </span>
);
export const Legend = ({ series, bar }) => (
  <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 12, color: INK2, padding: "0 4px" }}>
    {series.map((s) => <LegendSwatch key={s.key} color={s.color} label={s.label} bar={bar} />)}
  </div>
);

// ── charts (one y-axis each; different scales go in separate charts) ──
const axis = { stroke: "#D1D5DB", tick: { fontSize: 11, fill: "#6b7280" }, tickLine: false };

function ChartTip({ active, payload, label, series, fmt }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  return (
    <div style={{ background: "#fff", borderRadius: 12, padding: "10px 12px", boxShadow: "0 8px 24px rgba(0,0,0,0.12)", fontSize: 13, minWidth: 180 }}>
      <div style={{ fontWeight: 700, color: INK, marginBottom: 6 }}>{fmtDay(label, { weekday: "short", day: "numeric", month: "short" })}</div>
      {series.map((s) => (
        <div key={s.key} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 3 }}>
          <span style={{ width: 10, height: 10, borderRadius: 3, background: s.color }} />
          <span style={{ flex: 1, color: INK2 }}>{s.label}</span><b style={{ color: INK }}>{fmt(r[s.key])}</b>
        </div>
      ))}
    </div>
  );
}

// data: [{ day, [key]: number|null }]; series: [{ key, label, color }]
export function DailyLines({ data, series, height = 260, fmt = (v) => fmtNum(v), yFmt, allowDecimals = false }) {
  const dots = data.length <= 14; // one or two days: a line alone wouldn't show anything
  return (
    <>
      {series.length > 1 && <Legend series={series} />}
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
          <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
          <XAxis dataKey="day" tickFormatter={(d) => fmtDay(d)} {...axis} minTickGap={18} />
          <YAxis {...axis} width={40} axisLine={false} allowDecimals={allowDecimals} tickFormatter={yFmt} domain={[0, "auto"]} />
          <Tooltip content={<ChartTip series={series} fmt={fmt} />} cursor={{ stroke: "rgba(0,0,0,0.15)", strokeWidth: 1 }} />
          {series.map((s) => (
            <Line key={s.key} type="monotone" dataKey={s.key} stroke={s.color} strokeWidth={2} isAnimationActive={false}
              dot={dots ? { r: 4, fill: s.color, stroke: "#fff", strokeWidth: 2 } : false}
              activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </>
  );
}

// Stacked daily bars (e.g. new + returning). The stack total is shown in the tooltip.
export function StackedDaily({ data, series, height = 220 }) {
  const withTotal = data.map((r) => ({ ...r, _total: series.reduce((a, s) => a + (r[s.key] || 0), 0) }));
  const tipSeries = [...series, { key: "_total", label: "Total", color: "transparent" }];
  return (
    <>
      <Legend series={series} bar />
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={withTotal} margin={{ top: 8, right: 16, left: 0, bottom: 4 }} barCategoryGap="20%">
          <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
          <XAxis dataKey="day" tickFormatter={(d) => fmtDay(d)} {...axis} minTickGap={18} />
          <YAxis {...axis} width={40} axisLine={false} allowDecimals={false} />
          <Tooltip content={<ChartTip series={tipSeries} fmt={(v) => fmtNum(v)} />} cursor={{ fill: "rgba(171,31,16,0.05)" }} />
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} stackId="a" fill={s.color} maxBarSize={36} isAnimationActive={false}
              stroke="#fff" strokeWidth={1} radius={i === series.length - 1 ? [4, 4, 0, 0] : 0} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </>
  );
}

// Horizontal bars in plain HTML (labels stay readable on phones).
// items: [{ key, label, values: [number, …] }]; series: [{ key, label, color }] — one bar per series per row.
export function HBars({ items, series, empty }) {
  const [hover, setHover] = useState(null);
  if (!items.length) return <Empty>{empty}</Empty>;
  const max = Math.max(1, ...items.flatMap((it) => it.values));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {series.length > 1 && <Legend series={series} bar />}
      {items.map((it) => (
        <div key={it.key} onMouseEnter={() => setHover(it.key)} onMouseLeave={() => setHover(null)}
          style={{ display: "grid", gridTemplateColumns: "minmax(90px, 34%) 1fr", gap: 10, alignItems: "center", padding: "3px 4px",
            borderRadius: 8, background: hover === it.key ? "rgba(171,31,16,0.05)" : "transparent" }}>
          <span style={{ fontSize: 13, color: INK, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={it.label}>{it.label}</span>
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            {series.map((s, i) => (
              <div key={s.key} style={{ display: "flex", alignItems: "center", gap: 8 }} title={`${it.label} · ${s.label}: ${fmtNum(it.values[i])}`}>
                <div style={{ flex: 1, height: 10, background: "rgba(0,0,0,0.04)", borderRadius: 4 }}>
                  <div style={{ width: `${(it.values[i] / max) * 100}%`, minWidth: it.values[i] > 0 ? 3 : 0, height: "100%", background: s.color, borderRadius: 4 }} />
                </div>
                <span style={{ fontSize: 12, fontWeight: 700, color: INK, minWidth: 64, textAlign: "right", whiteSpace: "nowrap" }}>
                  {fmtNum(it.values[i])}{series.length > 1 && <span style={{ fontWeight: 500, color: MUTED }}> {s.short || s.label.toLowerCase()}</span>}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// steps: output of funnel() — bar width is relative to the first step
export function Funnel({ steps }) {
  const first = Math.max(1, steps[0]?.value || 0);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {steps.map((s, i) => (
        <div key={s.label} style={{ display: "grid", gridTemplateColumns: "minmax(120px, 34%) 1fr", gap: 10, alignItems: "center" }}>
          <span style={{ fontSize: 13, color: INK }}>{i + 1}. {s.label}</span>
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <div style={{ flex: 1, height: 22, background: "rgba(0,0,0,0.04)", borderRadius: 4 }}>
              <div style={{ width: `${Math.min(100, (s.value / first) * 100)}%`, minWidth: s.value > 0 ? 3 : 0, height: "100%", background: C1, borderRadius: 4 }} />
            </div>
            <span style={{ fontSize: 13, fontWeight: 800, color: INK, minWidth: 44, textAlign: "right" }}>{fmtNum(s.value)}</span>
            <span style={{ fontSize: 12, color: MUTED, minWidth: 92, whiteSpace: "nowrap" }}>
              {i === 0 ? "start" : `${fmtPct(s.ofPrev)} of step ${i}`}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

// ── raw events table (one row per day × event, days with no events aren't listed) + CSV ──
export function downloadCSV(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const COLS = [["day", "Day"], ["event", "Event"], ["label", "Meaning"], ["count", "Count"], ["users", "Users"]];

// rows: fillDays() output
export function EventsTable({ rows, filename }) {
  const [sort, setSort] = useState({ key: "day", dir: -1 });
  const flat = useMemo(() => rows.flatMap(({ day, d }) => Object.entries(d.events || {})
    .map(([event, v]) => ({ day, event, label: eventLabel(event), count: Number(v?.count) || 0, users: Number(v?.users) || 0 }))
    .filter((r) => r.count || r.users)), [rows]);
  const sorted = useMemo(() => [...flat].sort((a, b) => {
    const x = a[sort.key], y = b[sort.key];
    const c = typeof x === "number" ? x - y : String(x).localeCompare(String(y));
    return c * sort.dir || b.day.localeCompare(a.day) || a.event.localeCompare(b.event);
  }), [flat, sort]);
  const click = (key) => setSort((s) => (s.key === key ? { key, dir: -s.dir } : { key, dir: key === "day" || key === "count" || key === "users" ? -1 : 1 }));
  return (
    <Section title="Raw events" sub="Count and unique users per day, for every event. Days with no events aren't listed. Click a column to sort."
      right={<button className="th-btn-outline" style={{ ...GL.btnOutline, opacity: flat.length ? 1 : 0.5 }} disabled={!flat.length}
        onClick={() => downloadCSV(filename, toCSV(sorted, COLS))}>⬇ Export CSV</button>}>
      {!flat.length ? <Empty>No events in this range.</Empty> : (
        <div style={{ overflowX: "auto", maxHeight: 460, overflowY: "auto" }}>
          <table className="fa-table">
            <thead>
              <tr>
                {COLS.map(([k, h]) => (
                  <th key={k} onClick={() => click(k)} style={{ textAlign: k === "count" || k === "users" ? "right" : "left" }}>
                    {h}{sort.key === k ? (sort.dir < 0 ? " ↓" : " ↑") : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={`${r.day}|${r.event}`}>
                  <td>{fmtDay(r.day, { weekday: "short", day: "numeric", month: "short" })}</td>
                  <td style={{ fontFamily: "ui-monospace, monospace", fontSize: 12 }}>{r.event}</td>
                  <td style={{ color: MUTED }}>{r.label}</td>
                  <td style={{ textAlign: "right", fontWeight: 700 }}>{fmtNum(r.count)}</td>
                  <td style={{ textAlign: "right", fontWeight: 700 }}>{fmtNum(r.users)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
