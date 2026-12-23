"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  LineChart, Line, BarChart, Bar, Cell, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer, ReferenceArea, ReferenceLine,
} from "recharts";
import {
  GL, C1, C2, C_INK, GOOD, BAD, WARN, WEEKDAYS, istToday, addDays, daysBetween, fmtDay, weekdayIdx, computeRange,
  useRangeParam, useMetaSnapshot, useDhruvi, useMoney, ratio, fmtPct, fmtRoas, fmtInt, fmtNum1, round, empty, addInto, zeroIfReported,
  withMetrics, pctChange, notReported, listReports, NA, NA_TEXT, RoasValue, entityRows, sliceBreakdowns, sliceHourly, NotForCustom,
  PageShell, RangeBar, Section, Segmented, TipBox, TipRow, LegendDot, Legend, Empty,
} from "./shared";
import TodayActions from "./TodayActions";
import PriceAnalysis from "./PriceAnalysis";

// Meta Ads performance — only data from the Meta API (purchases and revenue are what Meta reports: pixel purchase
// count and purchase value). Each date range is cached in S3 separately; the page never calls Meta on load,
// "Refresh now" pulls the selected range (at most once every 30 min per range).

// ── Every threshold on this page — tune here ──
const RULES = {
  roasTarget: 1.5,
  lowDataSpend: 300,           // below this spend (₹) ROAS is shown grey with "low data" instead of green / red
  settlingDays: 2, // Meta keeps attributing purchases for 1–2 days, so the newest days are shaded as provisional
  working: {
    minRoas: 1.5,              // ROAS at or above this
    cheapCppMinSpend: 500,     // …or cost per purchase below the account average, with at least this much spend (₹)
  },
  notWorking: {
    zeroPurchaseSpend: 500,    // spend above this (₹) with zero purchases
    maxRoas: 1.0,              // …or ROAS below this
    minSpendForRoas: 300,      // (only judge ROAS once an ad has spent this much, ₹)
  },
  fatigue: {
    minFrequency: 3,           // frequency above this
    minCtrDropPct: 20,         // …and CTR down at least this much vs the previous period
  },
  cheapestHours: 3,            // highlight this many cheapest hours (cost per purchase)
  minHourPurchases: 2,         // an hour needs this many purchases before its cost per purchase counts
};

export default function MetaAdsPage() {
  return (
    <Suspense fallback={null}>
      <MetaAds />
    </Suspense>
  );
}

function MetaAds() {
  const user = useDhruvi();
  const allowed = ["dhruvi", "riddhi", "jagat"].includes(user);
  const data = useMetaSnapshot(allowed);
  const { snap, error } = data;
  const rp = useRangeParam(snap);
  const money = useMoney(snap?.account?.currency);
  const [level, setLevel] = useState("campaign");
  const [sort, setSort] = useState({ key: "spend", dir: -1 });
  const actual = useActualRevenue(allowed);
  const folders = useFolders();

  // every range is cut from the one cached snapshot — switching tabs never calls Meta
  const view = useMemo(() => (snap && !rp.range.error ? buildView(snap, rp.range, money, actual.days) : null), [snap, rp.range, money, actual.days]);
  const salesWeeks = useMemo(() => (snap ? buildSalesWeeks(snap) : null), [snap]);

  const COLUMNS = [
    { key: "name", label: level === "ad" ? "Ad" : "Campaign", text: true },
    { key: "spend", label: "Spend", fmt: (v) => money(v) },
    { key: "impressions", label: "Impr.", fmt: fmtInt },
    { key: "clicks", label: "Clicks", fmt: fmtInt },
    { key: "ctr", label: "CTR", fmt: (v) => fmtPct(v) },
    { key: "cpc", label: "CPC", fmt: (v) => money(v, 2) },
    { key: "cpm", label: "CPM", fmt: (v) => money(v) },
    { key: "frequency", label: "Freq.", fmt: (v) => (v ? v.toFixed(2) : rp.range.preset === "custom" ? <NotForCustom /> : "—") },
    { key: "purchases", label: "Purchases", fmt: fmtInt },
    { key: "cpp", label: "Cost / purchase", fmt: (v) => money(v) },
    { key: "revenue", label: "Revenue", fmt: (v) => money(v) },
    { key: "roas", label: "ROAS", fmt: fmtRoas },
  ];
  const rows = useMemo(() => {
    if (!view) return [];
    return [...view.table[level]].sort((a, b) => {
      const x = a[sort.key], y = b[sort.key];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * sort.dir;
    });
  }, [view, level, sort]);

  if (!user) return null;
  if (!allowed) return <PageShell title="Meta Ads"><div style={{ ...GL.card, padding: 18, fontSize: 14, color: "#7b241c" }}>You don't have access to Meta Ads.</div></PageShell>;

  const s = view?.summary;
  const tz = snap?.account?.timezone || "the ad account's time zone";

  return (
    <PageShell title="Meta Ads">
      <RangeBar rp={rp} data={data} />
      {error && <div style={{ ...GL.card, padding: 16, fontSize: 13, color: "#c0392b" }}>{error}</div>}

      {/* Today's actions: independent of the selected range (the current 15-day goal) */}
      {snap && <TodayActions snap={snap} money={money} actualDays={actual.days} />}

      {view && (
        <>
          {/* Stacked file folders: one tab per section; the chosen folder comes to the front */}
          <FolderStack folders={folders}>

          <Folder id="working" folders={folders}>
            {/* What's working and what's not, for campaigns or ads, over the range picked above */}
            <WhatsWorking snap={snap} money={money} picked={rp.range} />
          </Folder>

          <Folder id="summary" folders={folders}>
            {/* Summary */}
            <div className="ma-grid-4">
              <Kpi label="Spend" value={money(s.cur.spend)} cur={s.cur.spend} prev={s.prev.spend} neutral />
              <Kpi label="Revenue · Meta" na={s.cur.revenue == null} value={money(s.cur.revenue)} cur={s.cur.revenue} prev={s.prev.revenue} />
              <Kpi label="ROAS · Meta" na={s.cur.revenue == null} value={fmtRoas(s.cur.roas)} cur={s.cur.roas} prev={s.prev.roas}
                extra={s.cur.roas == null ? null : (
                  <span style={{ color: s.cur.roas >= RULES.roasTarget ? GOOD : BAD, fontWeight: 700 }}>
                    {s.cur.roas >= RULES.roasTarget ? "✓ at/above" : "✕ below"} target {RULES.roasTarget}
                  </span>
                )}
                bar={s.cur.roas == null ? null : <TargetBar value={s.cur.roas} target={RULES.roasTarget} />} />
              <Kpi label="Purchases" na={s.cur.purchases == null} value={fmtInt(s.cur.purchases)} cur={s.cur.purchases} prev={s.prev.purchases} />
              <Kpi label="Cost per purchase" na={s.cur.purchases == null} value={money(s.cur.cpp)} cur={s.cur.cpp} prev={s.prev.cpp} lowerIsBetter />
              <Kpi label="CPC" value={money(s.cur.cpc, 2)} cur={s.cur.cpc} prev={s.prev.cpc} lowerIsBetter />
              <Kpi label="CTR" value={fmtPct(s.cur.ctr)} cur={s.cur.ctr} prev={s.prev.ctr} />
              <Kpi label="CPM" value={money(s.cur.cpm)} cur={s.cur.cpm} prev={s.prev.cpm} lowerIsBetter />
            </div>

            {view.settlingFrom && (
              <div style={{ ...GL.card, padding: "10px 16px", fontSize: 12.5, color: "#92400e", background: "rgba(254,243,199,0.7)" }}>
                ⏳ Purchase data for {fmtDay(view.settlingFrom)} – {fmtDay(view.until)} is still settling — Meta keeps attributing purchases
                for 1–2 days, so recent revenue and ROAS may still rise. Those days are shaded in the charts.
              </div>
            )}
          </Folder>

          <Folder id="actual" folders={folders}>
            {/* Actual revenue (Razorpay + App), entered by hand */}
            <ActualRevenue view={view} actual={actual} money={money} />
          </Folder>

          <Folder id="daily" folders={folders}>
            {/* Daily trend */}
            <Section title="Daily trend" sub="Spend vs revenue, and ROAS per day. Hover a day for details.">
              <Legend>
                <LegendDot color={C1} label="Spend" />
                <LegendDot color={C2} label="Revenue (Meta)" />
                {view.actual.days > 0 && <LegendDot color={C_ACT} label="Actual revenue (Razorpay + App)" />}
                {view.settlingFrom && <LegendDot color="rgba(0,0,0,0.07)" label="Still settling" bar />}
              </Legend>
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={view.series} syncId="ma-day" margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={(d) => fmtDay(d)} tick={{ fontSize: 11, fill: "#7b6b6b" }} tickLine={false} axisLine={false} minTickGap={18} />
                  <YAxis tick={{ fontSize: 11, fill: "#7b6b6b" }} tickLine={false} axisLine={false} width={58} tickFormatter={(v) => money(v)} />
                  {view.settlingFrom && <ReferenceArea x1={view.settlingFrom} x2={view.until} fill="rgba(0,0,0,0.07)" />}
                  <Tooltip content={<DayTooltip money={money} />} cursor={{ stroke: "rgba(0,0,0,0.15)", strokeWidth: 1 }} />
                  <Line type="monotone" dataKey="spend" stroke={C1} strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }} />
                  <Line type="monotone" dataKey="revenue" stroke={C2} strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }} />
                  {view.actual.days > 0 && <Line type="monotone" dataKey="actual" stroke={C_ACT} strokeWidth={2} strokeDasharray="6 3" dot={{ r: 2.5, fill: C_ACT }} activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }} />}
                </LineChart>
              </ResponsiveContainer>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#7b6b6b", padding: "4px 4px 0" }}>
                ROAS (Meta){view.actual.days > 0 && <span style={{ color: C_ACT }}> · true ROAS (Razorpay + App) on days you entered</span>} · dashed line = target {RULES.roasTarget}
              </div>
              <ResponsiveContainer width="100%" height={150}>
                <LineChart data={view.series} syncId="ma-day" margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={(d) => fmtDay(d)} tick={{ fontSize: 11, fill: "#7b6b6b" }} tickLine={false} axisLine={false} minTickGap={18} />
                  <YAxis tick={{ fontSize: 11, fill: "#7b6b6b" }} tickLine={false} axisLine={false} width={58} domain={[0, (max) => Math.max(RULES.roasTarget * 1.3, Math.ceil(max * 2) / 2)]} />
                  {view.settlingFrom && <ReferenceArea x1={view.settlingFrom} x2={view.until} fill="rgba(0,0,0,0.07)" />}
                  <ReferenceLine y={RULES.roasTarget} stroke={GOOD} strokeDasharray="5 4" />
                  <Tooltip content={<DayTooltip money={money} />} cursor={{ stroke: "rgba(0,0,0,0.15)", strokeWidth: 1 }} />
                  <Line type="monotone" dataKey="roas" stroke={C_INK} strokeWidth={2} connectNulls dot={view.series.length <= 31 ? { r: 2.5, fill: C_INK } : false} activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }} />
                  {view.actual.days > 0 && <Line type="monotone" dataKey="trueRoas" stroke={C_ACT} strokeWidth={2} strokeDasharray="6 3" dot={{ r: 2.5, fill: C_ACT }} activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }} />}
                </LineChart>
              </ResponsiveContainer>
            </Section>
          </Folder>

          <Folder id="wow" folders={folders}>
            {/* Week on week */}
            <WeekOnWeek weeks={view.weeks} money={money} />
          </Folder>

          <Folder id="pnl" folders={folders}>
            {/* Per day P&L: actual revenue after GST / app-store cuts − Meta spend − fixed costs, every day with data */}
            {snap && <DailyPnl snap={snap} actualDays={actual.days} money={money} />}
          </Folder>

          <Folder id="sales" folders={folders}>
            {/* Sales week on week: always the last 90 days, whatever range is picked above */}
            {salesWeeks && <SalesWeeks data={salesWeeks} money={money} />}
          </Folder>

          <Folder id="price" folders={folders}>
            {/* Price analysis: last 30 days, which price gives the best ROAS / conversion */}
            {snap && <PriceAnalysis snap={snap} money={money} roasTarget={RULES.roasTarget} />}
          </Folder>

          <Folder id="table" folders={folders}>
            {/* Campaign / ad table */}
            <Section title={level === "ad" ? "Ads" : "Campaigns"} sub={`${rows.length} with delivery in this range. Tap a column to sort.`}
              right={<Segmented value={level} onChange={setLevel} options={[["campaign", "Campaigns"], ["ad", "Ads"]]} />}>
              <div className="m-scroll-x" style={{ overflow: "auto", maxHeight: 560, borderRadius: 12, border: "1px solid rgba(171,31,16,0.08)", background: "rgba(255,255,255,0.6)" }}>
                <table className="ma">
                  <thead>
                    <tr>
                      {COLUMNS.map((c) => (
                        <th key={c.key} className={`sortable ${c.text ? "l name" : ""}`}
                          onClick={() => setSort((p) => ({ key: c.key, dir: p.key === c.key ? -p.dir : c.text ? 1 : -1 }))}>
                          {c.label}{sort.key === c.key ? (sort.dir < 0 ? " ↓" : " ↑") : ""}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td className="l name">
                          <div style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{r.name}</div>
                          {level === "ad" && <div style={{ fontSize: 11, color: "#9b8b88", overflowWrap: "anywhere" }}>{r.campaign_name} · {r.adset_name}</div>}
                        </td>
                        {COLUMNS.slice(1).map((c) => (
                          <td key={c.key}>
                            {c.key === "roas" ? <RoasValue row={r} target={RULES.roasTarget} lowRoas={RULES.notWorking.maxRoas} lowDataSpend={RULES.lowDataSpend} />
                              : notReported(r, c.key) ? <NA /> : c.fmt(r[c.key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                    {!rows.length && <tr><td className="l" colSpan={COLUMNS.length} style={{ color: "#9b8b88", padding: 16 }}>Nothing delivered in this range.</td></tr>}
                  </tbody>
                </table>
              </div>
            </Section>
          </Folder>

          <Folder id="tod" folders={folders}>
            {/* Time of day */}
            <TimeOfDay hours={view.hours} money={money} tz={tz} />
          </Folder>

          <Folder id="dow" folders={folders}>
            {/* Day of week */}
            <DayOfWeek weekdays={view.weekdays} money={money} />
          </Folder>

          <Folder id="breakdowns" folders={folders}>
            {/* Breakdowns */}
            <div className="ma-grid-2">
              <Breakdown title="Age" list={view.breakdowns.age} money={money} />
              <Breakdown title="Region" list={view.breakdowns.region} money={money} limit={12} clicksOnly />
              <Breakdown title="Placement" list={view.breakdowns.placement} money={money} limit={12} />
              <Breakdown title="Device" list={view.breakdowns.device} money={money} />
            </div>
          </Folder>
          </FolderStack>
        </>
      )}
    </PageShell>
  );
}

const C_ACT = "#7c3aed"; // actual revenue (Razorpay + App) and true ROAS

// ── stacked file folders: vertical tabs down the left, the chosen folder open in front of the others ──
// title + hint = the tab (name, and what's inside in a few words), name = the folder's heading,
// about = what the folder is for (shown big at the top)
const FOLDERS = [
  { id: "working", icon: "✅", title: "What's working", hint: "Campaigns & ads to scale or cut", name: "What's working · what's not",
    about: "Your quick health check. Every campaign or ad is sorted into working well, not working, or getting tired, with the reason next to it, so you know what to scale, what to cut and what needs a fresh creative." },
  { id: "summary", icon: "📊", title: "Overview", hint: "Key numbers vs the period before", name: "Overview",
    about: "The headline numbers for the dates you picked: spend, Meta revenue, ROAS, purchases, cost per purchase, CPC, CTR and CPM, each compared with the period just before." },
  { id: "actual", icon: "💰", title: "Real revenue", hint: "Enter Razorpay + App sales", name: "Real revenue (Razorpay + App)",
    about: "Enter what really came in each day from Razorpay and the app. Meta misses some sales, so this shows your true ROAS and how much revenue Meta didn't attribute to any ad." },
  { id: "daily", icon: "📈", title: "Daily spend & revenue", hint: "Day-by-day chart", name: "Daily spend & revenue",
    about: "Spend against revenue, and ROAS, day by day. Use it to spot good and bad days and see whether things are moving in the right direction." },
  { id: "wow", icon: "🗓️", title: "Weekly comparison", hint: "Each week vs the week before", name: "Weekly comparison",
    about: "Each Monday to Sunday week side by side, with how much spend, revenue, ROAS, purchases, CPC and CTR changed from the week before." },
  { id: "pnl", icon: "🧾", title: "Daily profit & loss", hint: "Did each day make money?", name: "Daily profit & loss",
    about: "Whether each day actually made or lost money: actual revenue after GST and app-store cuts, minus Meta spend and your fixed costs (AWS and salaries), with a running total." },
  { id: "sales", icon: "📆", title: "90-day sales trend", hint: "Where sales are heading", name: "90-day sales trend",
    about: "Rolling 7-day sales and purchases over the last 90 days, whatever dates you picked, with where they're heading if the same trend carries on for another month." },
  { id: "price", icon: "🏷️", title: "Best price", hint: "Which price sells best", name: "Best price",
    about: "Which price shown to people brings the best ROAS and conversion, over the last 30 days, so you can choose the price to push." },
  { id: "table", icon: "📋", title: "All campaigns & ads", hint: "Every number, sortable", name: "All campaigns & ads",
    about: "Every campaign or ad that ran in the dates you picked, with all its numbers in one table. Tap any column to sort by it." },
  { id: "tod", icon: "🕐", title: "Best time of day", hint: "Hours that sell cheapest", name: "Best time of day",
    about: "Spend, purchases and cost per purchase by hour of the day, with the cheapest hours highlighted, to help decide when ads should run." },
  { id: "dow", icon: "📅", title: "Best day of week", hint: "Weekdays compared", name: "Best day of week",
    about: "How each weekday performs on spend, revenue and ROAS, so you can see which days are worth pushing harder." },
  { id: "breakdowns", icon: "🧩", title: "Audience breakdown", hint: "Age, region, placement, device", name: "Audience breakdown",
    about: "Who and where your results come from: age, region, placement and device." },
];
const FOLDERS_KEY = "ma-active-folder";

// The folder in front, remembered in this browser
function useFolders() {
  const [active, setActive] = useState(FOLDERS[0].id);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(FOLDERS_KEY);
      if (saved && FOLDERS.some((f) => f.id === saved)) setActive(saved);
    } catch { /* ignore */ }
  }, []);
  const pick = (id) => { setActive(id); try { localStorage.setItem(FOLDERS_KEY, id); } catch { /* ignore */ } };
  return { active, pick };
}

// Vertical tabs down the left (separate, never over the folder), the open folder big on the right, and two
// more folders' edges peeking out behind it.
function FolderStack({ folders, children }) {
  const { active, pick } = folders;
  const f = FOLDERS.find((x) => x.id === active) || FOLDERS[0];
  return (
    <div className="ma-fstack">
      <div className="ma-ftabs" role="tablist" aria-orientation="vertical">
        {FOLDERS.map((x) => {
          const on = x.id === f.id;
          return (
            <button key={x.id} role="tab" aria-selected={on} onClick={() => pick(x.id)}
              className={`ma-ftab${on ? " on" : ""}`}>
              <span className="ma-ftab-icon">{x.icon}</span>
              <span className="ma-ftab-text">
                <span className="ma-ftab-title">{x.title}</span>
                <span className="ma-ftab-hint">{x.hint}</span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="ma-fsheets">
        <div className="ma-fsheet back2" />
        <div className="ma-fsheet back1" />
        <div className="ma-fbody" role="tabpanel">
          <div className="ma-fhead">
            <div className="ma-ftitle">{f.icon} {f.name}</div>
            <div className="ma-fabout">{f.about}</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>{children}</div>
        </div>
      </div>
    </div>
  );
}

// One folder's contents (the section exactly as it was); only the folder in front renders
function Folder({ id, folders, children }) {
  return folders.active === id ? children : null;
}

const roasProps = { target: RULES.roasTarget, lowRoas: RULES.notWorking.maxRoas, lowDataSpend: RULES.lowDataSpend };

// ── all numbers for the page, from one snapshot (+ the hand-entered actual revenue, by day) ──
function buildView(snap, range, money, actualDays) {
  const { since, until, prevSince, prevUntil } = range;
  const isCur = (d) => d >= since && d <= until;
  const isPrev = (d) => d >= prevSince && d <= prevUntil;
  const today = snap.until; // last day in the fetched data
  const settleStart = addDays(today, -(RULES.settlingDays - 1));
  const settlingFrom = until >= settleStart ? (since > settleStart ? since : settleStart) : null;

  // per day (both periods) and per ad / campaign CTR in each period
  const byDay = {};
  const cur = empty(), prev = empty();
  const ctrIn = { cur: { ad: {}, campaign: {} }, prev: { ad: {}, campaign: {} } };
  for (const r of snap.daily) {
    addInto((byDay[r.date] ||= empty()), r);
    const p = isCur(r.date) ? "cur" : isPrev(r.date) ? "prev" : null;
    if (!p) continue;
    addInto(p === "cur" ? cur : prev, r);
    for (const [lvl, id] of [["ad", r.ad_id], ["campaign", snap.ads?.[r.ad_id]?.campaign_id]]) {
      const x = (ctrIn[p][lvl][id] ||= { c: 0, i: 0 });
      x.c += r.clicks; x.i += r.impressions;
    }
  }
  const summary = { cur: withMetrics(cur), prev: withMetrics(prev) };

  const n = daysBetween(since, until);
  // Actual revenue (Razorpay + App, full amounts for the day) vs what Meta attributed — only over the days entered,
  // so spend and Meta revenue are compared like for like. Account level only: it can't be split by ad / campaign.
  const actualRows = [];
  const act = { days: 0, rangeDays: n, razorpay: 0, app: 0, total: 0, spend: 0, meta: cur.revenue == null ? null : 0 };
  const series = Array.from({ length: n }, (_, i) => {
    const date = addDays(since, i);
    const d = withMetrics(zeroIfReported(byDay[date] || empty(), cur));
    const e = actualDays?.[date];
    const total = e ? (e.razorpay || 0) + (e.app || 0) : null;
    if (e) {
      act.days++; act.razorpay += e.razorpay || 0; act.app += e.app || 0; act.total += total; act.spend += d.spend;
      if (act.meta != null) act.meta += d.revenue || 0;
      actualRows.push({
        date, razorpay: e.razorpay || 0, app: e.app || 0, total, spend: d.spend, meta: d.revenue, by: e.by,
        unattributed: d.revenue == null ? null : total - d.revenue, trueRoas: ratio(total, d.spend), metaRoas: d.roas,
      });
    }
    return { date, spend: Math.round(d.spend), revenue: round(d.revenue), purchases: d.purchases, roas: d.roas, settling: !!settlingFrom && date >= settlingFrom,
      actual: total == null ? null : round(total), trueRoas: total == null ? null : ratio(total, d.spend), razorpay: e?.razorpay ?? null, app: e?.app ?? null };
  });
  const actual = {
    ...act, rows: actualRows.reverse(),
    unattributed: act.meta == null ? null : act.total - act.meta,
    trueRoas: ratio(act.total, act.spend), metaRoas: ratio(act.meta, act.spend),
  };

  // tables
  const ctrOf = (x) => (x && x.i > 0 ? (x.c / x.i) * 100 : null);
  const table = {};
  for (const lvl of ["campaign", "ad"]) {
    table[lvl] = entityRows(snap, range, lvl).filter((r) => r.spend > 0 || r.impressions > 0).map((r) => {
      const m = withMetrics(r);
      const before = ctrOf(ctrIn.prev[lvl][r.id]);
      const now = ctrOf(ctrIn.cur[lvl][r.id]) ?? m.ctr;
      return { ...m, ctrBefore: before, ctrChangePct: before && now != null ? ((now - before) / before) * 100 : null };
    });
  }

  // week on week: Mon–Sun weeks clipped to the range; WoW compares daily averages so partial weeks compare fairly
  const known = (d) => d >= snap.compareSince && d <= until; // days we have data for
  const weekStats = (start, clipFrom) => {
    const t = empty(); let days = 0;
    for (let i = 0; i < 7; i++) {
      const d = addDays(start, i);
      if (d < clipFrom || d > until || !known(d)) continue;
      days++; addInto(t, byDay[d] || empty());
    }
    return { ...withMetrics(zeroIfReported(t, bothPeriods)), days };
  };
  const bothPeriods = addInto(addInto(empty(), cur), prev);
  const perDay = (x, k) => (x.days && x[k] != null ? x[k] / x.days : null);
  const weeks = [];
  let wStart = addDays(since, -weekdayIdx(since));
  let prevWeek = weekStats(addDays(wStart, -7), snap.compareSince);
  for (; wStart <= until; wStart = addDays(wStart, 7)) {
    const cw = weekStats(wStart, since);
    const from = wStart < since ? since : wStart;
    const to = addDays(wStart, 6) > until ? until : addDays(wStart, 6);
    const ch = prevWeek.days ? {
      spend: pctChange(perDay(cw, "spend"), perDay(prevWeek, "spend")),
      revenue: pctChange(perDay(cw, "revenue"), perDay(prevWeek, "revenue")),
      purchases: pctChange(perDay(cw, "purchases"), perDay(prevWeek, "purchases")),
      roas: pctChange(cw.roas, prevWeek.roas), cpc: pctChange(cw.cpc, prevWeek.cpc), ctr: pctChange(cw.ctr, prevWeek.ctr),
    } : {};
    weeks.push({ ...cw, from, to, label: `${fmtDay(from)} – ${fmtDay(to)}`, partial: cw.days < 7, ch });
    prevWeek = weekStats(wStart, snap.compareSince);
  }

  // hours (hour of the ad impression)
  const hourMap = sliceHourly(snap, since, until);
  const hourRef = Object.values(hourMap).reduce((t, h) => addInto(t, h), empty());
  const hours = Array.from({ length: 24 }, (_, h) => {
    const x = withMetrics(zeroIfReported(addInto(empty(), hourMap[h] || {}), hourRef));
    return { hour: h, label: `${String(h).padStart(2, "0")}:00`, linkClicks: x.linkClicks, lpv: x.lpv, purchases: x.purchases, revenue: round(x.revenue), spend: x.spend,
      cpp: x.purchases >= RULES.minHourPurchases ? x.cpp : null };
  });
  const cheapest = hours.filter((h) => h.cpp != null).sort((a, b) => a.cpp - b.cpp).slice(0, RULES.cheapestHours).map((h) => h.hour);
  hours.forEach((h) => { h.cheap = cheapest.includes(h.hour); });

  // weekdays — averages per weekday (a range can hold e.g. 5 Mondays and 4 Sundays)
  const wd = WEEKDAYS.map((name) => ({ name, count: 0, t: empty() }));
  for (let i = 0; i < n; i++) {
    const d = addDays(since, i);
    const x = wd[weekdayIdx(d)];
    x.count++; addInto(x.t, byDay[d] || empty());
  }
  const avg = (v, count) => (count && v != null ? v / count : null);
  const weekdays = wd.map(({ name, count, t }) => {
    zeroIfReported(t, cur);
    return {
      name, count, linkClicks: avg(t.linkClicks, count), lpv: avg(t.lpv, count), purchases: avg(t.purchases, count),
      revenue: avg(t.revenue, count), spend: avg(t.spend, count), totalSpend: t.spend, roas: ratio(t.revenue, t.spend),
    };
  });

  const breakdowns = {};
  for (const [name, list] of Object.entries(sliceBreakdowns(snap, since, until))) {
    breakdowns[name] = list.map(withMetrics).filter((x) => x.spend > 0).sort((a, b) => b.spend - a.spend);
  }

  return { since, until, settlingFrom, summary, series, actual, table, weeks, hours, weekdays, breakdowns };
}

// ── sales week on week: rolling 7-day windows over the last 90 days, independent of the selected range ──
// One window per day: the first starts on the first Monday in the last 90 days (Mon–Sun), the next starts a day
// later (Tue–Mon), and so on until a window ends on the last day in the data (snap.until). Every window is a full
// 7 days. WoW % compares each window with the 7 days just before it. Revenue and purchases are what Meta reports
// (pixel purchase value / count).
const SALES_DAYS = 90;
function buildSalesWeeks(snap) {
  const today = snap.until;
  const first90 = addDays(today, -(SALES_DAYS - 1));
  const start = addDays(first90, (7 - weekdayIdx(first90)) % 7); // first Monday on or after it
  const known = (d) => d >= snap.compareSince && d <= today;
  const byDay = {};
  for (const r of snap.daily) addInto((byDay[r.date] ||= empty()), r);
  const ref = Object.values(byDay).reduce((t, d) => addInto(t, d), empty()); // a field reported at all → missing days are real zeros
  const settleStart = addDays(today, -(RULES.settlingDays - 1));

  const block = (from, to) => {
    const t = empty(); let days = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) { if (!known(d)) continue; days++; addInto(t, byDay[d] || empty()); }
    return { ...withMetrics(zeroIfReported(t, ref)), days };
  };
  const perDay = (x, k) => (x.days && x[k] != null ? x[k] / x.days : null);

  const weeks = [];
  for (let from = start; addDays(from, 6) <= today; from = addDays(from, 1)) {
    const to = addDays(from, 6);
    const cur = block(from, to);
    const prev = block(addDays(from, -7), addDays(from, -1));
    weeks.push({
      ...cur, from, to, partial: cur.days < 7, settling: to >= settleStart,
      label: `${fmtDay(from, { weekday: "short", day: "numeric", month: "short" })} – ${fmtDay(to, { weekday: "short", day: "numeric", month: "short" })}`,
      revenue: round(cur.revenue),
      ch: {
        revenue: prev.days ? pctChange(perDay(cur, "revenue"), perDay(prev, "revenue")) : null,
        purchases: prev.days ? pctChange(perDay(cur, "purchases"), perDay(prev, "purchases")) : null,
        spend: prev.days ? pctChange(perDay(cur, "spend"), perDay(prev, "spend")) : null,
        roas: prev.days ? pctChange(cur.roas, prev.roas) : null,
        cpp: prev.days ? pctChange(cur.cpp, prev.cpp) : null,
      },
    });
  }
  const total = withMetrics(zeroIfReported(block(start, today), ref));
  return { weeks, start, until: today, total, projection: projectSales(byDay, ref, start, addDays(settleStart, -1), today) };
}

// ── projection: "if the same trajectory continues for 30 more days" ──
// A straight-line trend (least squares) through the daily revenue / purchases from `start` to the last settled day
// (still-settling days are left out — they're understated). Extended to the 7 days ending 30 days after the latest
// day in the data, never below 0. The ± is how far past 7-day totals typically sat from the same line (RMS), so
// it shows how noisy the history is — it is not a guarantee.
const PROJECT_DAYS = 30;
function projectSales(byDay, ref, start, fitUntil, today) {
  const n = daysBetween(start, fitUntil);
  if (n < 14) return null; // too little settled history for a trend
  const projTo = addDays(today, PROJECT_DAYS), projFrom = addDays(projTo, -6);
  const xOf = (d) => daysBetween(start, d) - 1;
  const one = (key) => {
    if (ref[key] == null) return null; // Meta never reported it
    const ys = Array.from({ length: n }, (_, i) => byDay[addDays(start, i)]?.[key] || 0);
    const mx = (n - 1) / 2, my = ys.reduce((a, b) => a + b, 0) / n;
    let sxy = 0, sxx = 0;
    ys.forEach((y, x) => { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; });
    const slope = sxx ? sxy / sxx : 0, at = (x) => my + slope * (x - mx);
    const week = (fromX) => { let s = 0; for (let i = 0; i < 7; i++) s += Math.max(0, at(fromX + i)); return s; };
    // typical gap between actual and trend 7-day totals, over every 7-day window in the fitted days
    let sq = 0, cnt = 0;
    for (let x = 0; x + 6 < n; x++) { let actual = 0; for (let i = 0; i < 7; i++) actual += ys[x + i]; sq += (actual - week(x)) ** 2; cnt++; }
    const lastActual = ys.slice(-7).reduce((a, b) => a + b, 0);
    return {
      projected: week(xOf(projFrom)),
      spread: cnt ? Math.sqrt(sq / cnt) : null,
      lastActual,                                 // last settled 7 days, actual
      perWeek: slope * 7,                         // trend: change in a 7-day total per week
    };
  };
  return {
    fitFrom: start, fitUntil, projFrom, projTo, lastFrom: addDays(fitUntil, -6),
    revenue: one("revenue"), purchases: one("purchases"),
  };
}

function SalesWeeks({ data, money }) {
  const { weeks, start, until, total } = data;
  const Ch = ({ v, lowerIsBetter, neutral }) => {
    if (v == null) return <span style={{ color: "#c0b0b0" }}>—</span>;
    const good = lowerIsBetter ? v < 0 : v > 0;
    const color = neutral || Math.abs(v) < 0.5 ? "#7b6b6b" : good ? GOOD : BAD;
    return <span style={{ color, fontSize: 11.5, fontWeight: 600 }}>{arrow(v)} {fmtChange(v)}</span>;
  };
  const cell = (main, change) => (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 1 }}><span>{main}</span>{change}</div>
  );
  const weekTitle = (w) => `${w.label}${w.partial ? ` · ${w.days} days` : ""}${w.settling ? " · still settling" : ""}`;
  // one chart per measure (different scales); x = the day each 7-day window starts; shaded = windows with settling days
  const settleFrom = weeks.find((w) => w.settling)?.from;
  const chart = (key, color, fmt, label) => (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={weeks} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
        <XAxis dataKey="from" tickFormatter={(d) => fmtDay(d)} {...axisProps} interval="preserveStartEnd" minTickGap={18} />
        {settleFrom && <ReferenceArea x1={settleFrom} x2={weeks[weeks.length - 1].from} fill="rgba(0,0,0,0.07)" />}
        <YAxis {...axisProps} width={58} tickFormatter={fmt} allowDecimals={false} />
        <Tooltip cursor={{ fill: "rgba(171,31,16,0.05)" }} content={({ active, payload }) => {
          if (!active || !payload?.length) return null;
          const w = payload[0].payload;
          return (
            <TipBox title={weekTitle(w)}>
              <TipRow color={color} label={label} value={w[key] == null ? NA_TEXT : fmt(w[key])} />
              <div style={{ fontSize: 12, marginTop: 2 }}>WoW <Ch v={w.ch[key]} /></div>
            </TipBox>
          );
        }} />
        <Line type="monotone" dataKey={key} stroke={color} strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: "#fff", strokeWidth: 2 }} />
      </LineChart>
    </ResponsiveContainer>
  );

  return (
    <Section title="Sales week on week · last 90 days"
      sub={`Rolling 7-day windows, one per day: the first starts on the first Monday in the last 90 days (${fmtDay(start, { weekday: "short", day: "numeric", month: "short" })}), each next one starts a day later. Always the last 90 days, whatever range is picked above. Revenue and purchases (conversions) are what Meta reports. WoW % compares each window with the 7 days just before it.`}>
      <div style={{ fontSize: 13, color: "#374151" }}>
        Total {fmtDay(start)} – {fmtDay(until, { day: "numeric", month: "short", year: "numeric" })}: <b>{notReported(total, "revenue") ? NA_TEXT : money(total.revenue)}</b> revenue ·{" "}
        <b>{notReported(total, "purchases") ? NA_TEXT : fmtInt(total.purchases)}</b> purchases · {money(total.spend)} spent
        {total.roas != null && <> · ROAS <b>{fmtRoas(total.roas)}</b></>}
      </div>

      <div className="ma-grid-2">
        <MiniChart title="Revenue per 7 days" sub="Meta-reported purchase value, by the day each window starts. Shaded = still settling.">
          {chart("revenue", C2, (v) => money(v), "Revenue")}
        </MiniChart>
        <MiniChart title="Purchases per 7 days" sub="Number of conversions, by the day each window starts. Shaded = still settling.">
          {chart("purchases", C1, (v) => fmtInt(v), "Purchases")}
        </MiniChart>
      </div>

      <div className="m-scroll-x" style={{ overflow: "auto", maxHeight: 520, borderRadius: 12, border: "1px solid rgba(171,31,16,0.08)", background: "rgba(255,255,255,0.6)" }}>
        <table className="ma">
          <thead>
            <tr><th className="l name">7 days</th><th>Revenue</th><th>Purchases</th><th>Spend</th><th>ROAS</th><th>Cost / purchase</th></tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.from}>
                <td className="l name">
                  <div style={{ fontWeight: 600 }}>{w.label}</div>
                  {(w.partial || w.settling) && (
                    <div style={{ fontSize: 11, color: w.settling ? WARN : "#9b8b88" }}>
                      {[w.partial && `${w.days} day${w.days === 1 ? "" : "s"}`, w.settling && "still settling"].filter(Boolean).join(" · ")}
                    </div>
                  )}
                </td>
                <td>{cell(notReported(w, "revenue") ? <NA /> : money(w.revenue), <Ch v={w.ch.revenue} />)}</td>
                <td>{cell(notReported(w, "purchases") ? <NA /> : fmtInt(w.purchases), <Ch v={w.ch.purchases} />)}</td>
                <td>{cell(money(w.spend), <Ch v={w.ch.spend} neutral />)}</td>
                <td>{cell(<RoasValue row={w} {...roasProps} />, <Ch v={w.ch.roas} />)}</td>
                <td>{cell(notReported(w, "purchases") ? <NA /> : money(w.cpp), <Ch v={w.ch.cpp} lowerIsBetter />)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <SalesProjection p={data.projection} money={money} />
    </Section>
  );
}

function SalesProjection({ p, money }) {
  const long = { weekday: "short", day: "numeric", month: "short" };
  const box = { background: "rgba(255,255,255,0.55)", borderRadius: 14, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10 };
  if (!p) return <div style={box}><Empty>Not enough settled history yet to project a trend (needs at least 14 days).</Empty></div>;
  const tile = (label, x, fmt) => {
    if (!x) return (
      <div style={{ ...GL.card, padding: "14px 16px", minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: "#7b6b6b", textTransform: "uppercase", letterSpacing: "0.05em" }}>{label}</div>
        <div style={{ fontSize: 24, fontWeight: 800, margin: "4px 0 2px" }}><NA /></div>
        <div style={{ fontSize: 12, color: "#9b8b88" }}>Not reported by Meta</div>
      </div>
    );
    const ch = pctChange(x.projected, x.lastActual);
    const up = x.perWeek > 0;
    return (
      <div style={{ ...GL.card, padding: "14px 16px", minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: "#7b6b6b", textTransform: "uppercase", letterSpacing: "0.05em" }}>{label}</div>
        <div style={{ fontSize: 26, fontWeight: 800, color: "#1a0a09", margin: "4px 0 2px" }}>{fmt(x.projected)}</div>
        {x.spread != null && <div style={{ fontSize: 12, color: "#7b6b6b" }}>roughly {fmt(Math.max(0, x.projected - x.spread))} – {fmt(x.projected + x.spread)}</div>}
        <div style={{ fontSize: 12, color: "#374151", marginTop: 6 }}>
          vs {fmt(x.lastActual)} in the last settled 7 days
          {ch != null && <span style={{ fontWeight: 700, color: Math.abs(ch) < 0.5 ? "#7b6b6b" : ch > 0 ? GOOD : BAD }}> ({arrow(ch)} {fmtChange(ch)})</span>}
        </div>
        <div style={{ fontSize: 12, color: "#9b8b88", marginTop: 2 }}>
          Trend: {up ? "+" : x.perWeek < 0 ? "−" : ""}{fmt(Math.abs(x.perWeek))} per 7 days, every week
        </div>
      </div>
    );
  };
  return (
    <div style={box}>
      <div>
        <div style={{ fontSize: 13, fontWeight: 700, color: "#1a0a09" }}>
          Projection · the last 7 days of the next 30 ({fmtDay(p.projFrom, long)} – {fmtDay(p.projTo, long)})
        </div>
        <div style={{ fontSize: 11.5, color: "#9b8b88", lineHeight: 1.45 }}>
          If the same trajectory continues: a straight-line trend through daily Meta revenue and purchases from {fmtDay(p.fitFrom)} to {fmtDay(p.fitUntil)}
          {" "}(still-settling days left out), extended 30 days. The range shows how far past 7-day totals usually sat from that trend. It doesn&apos;t
          know about budget changes, new ads, sales or festivals, so treat it as a direction, not a forecast.
        </div>
      </div>
      <div className="ma-grid-2">
        {tile("Projected revenue · 7 days", p.revenue, (v) => money(v))}
        {tile("Projected purchases · 7 days", p.purchases, (v) => fmtInt(v))}
      </div>
    </div>
  );
}

// ── pieces ──

function Kpi({ label, value, cur, prev, lowerIsBetter, neutral, extra, bar, na }) {
  if (na) {
    return (
      <div style={{ ...GL.card, padding: "14px 16px", minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: "#7b6b6b", textTransform: "uppercase", letterSpacing: "0.05em" }}>{label}</div>
        <div className="kpi-value" style={{ fontSize: 26, fontWeight: 800, margin: "4px 0 2px" }}><NA /></div>
        <div style={{ fontSize: 12, color: "#9b8b88" }}>Not reported by Meta</div>
      </div>
    );
  }
  const change = pctChange(cur, prev);
  const good = change == null ? null : lowerIsBetter ? change < 0 : change > 0;
  const color = change == null || neutral || Math.abs(change) < 0.5 ? "#7b6b6b" : good ? GOOD : BAD;
  return (
    <div style={{ ...GL.card, padding: "14px 16px", minWidth: 0 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: "#7b6b6b", textTransform: "uppercase", letterSpacing: "0.05em" }}>{label}</div>
      <div className="kpi-value" style={{ fontSize: 26, fontWeight: 800, color: "#1a0a09", margin: "4px 0 2px", overflowWrap: "anywhere" }}>{value}</div>
      <div style={{ fontSize: 12, color, fontWeight: 600 }}>{change == null ? "no data before" : `${arrow(change)} ${fmtChange(change)} vs previous`}</div>
      {extra && <div style={{ fontSize: 12, marginTop: 4 }}>{extra}</div>}
      {bar}
    </div>
  );
}
const arrow = (c) => (c > 0 ? "▲" : c < 0 ? "▼" : "•");
const fmtChange = (c) => `${Math.abs(c).toFixed(c !== 0 && Math.abs(c) < 10 ? 1 : 0)}%`;

// ROAS on a 0 – 2×target track, with a tick at the target
function TargetBar({ value, target }) {
  const pos = Math.min(100, (value / (target * 2)) * 100);
  return (
    <div style={{ position: "relative", height: 6, borderRadius: 3, background: "rgba(0,0,0,0.07)", marginTop: 8 }}>
      <div style={{ width: `${pos}%`, height: "100%", borderRadius: 3, background: value >= target ? GOOD : BAD }} />
      <div title={`Target ${target}`} style={{ position: "absolute", left: "50%", top: -3, width: 2, height: 12, background: "#1a0a09" }} />
    </div>
  );
}

function WeekOnWeek({ weeks, money }) {
  // change cell: up is good unless lowerIsBetter
  const Ch = ({ v, lowerIsBetter, neutral, muted }) => {
    if (v == null) return <span style={{ color: "#c0b0b0" }}>—</span>;
    const good = lowerIsBetter ? v < 0 : v > 0;
    const color = muted || neutral || Math.abs(v) < 0.5 ? "#7b6b6b" : good ? GOOD : BAD;
    return <span style={{ color, fontSize: 11.5, fontWeight: 600 }}>{arrow(v)} {fmtChange(v)}</span>;
  };
  const cell = (main, change) => (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 1 }}>
      <span>{main}</span>{change}
    </div>
  );
  return (
    <Section title="Week on week" sub="Mon–Sun weeks. WoW % compares each week with the one before using daily averages, so partial weeks compare fairly.">
      {weeks.length ? (
        <>
          <Legend><LegendDot color={C1} label="Spend" bar /><LegendDot color={C2} label="Revenue" bar /></Legend>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={weeks} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} barGap={2}>
              <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#7b6b6b" }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={10} />
              <YAxis tick={{ fontSize: 11, fill: "#7b6b6b" }} tickLine={false} axisLine={false} width={58} tickFormatter={(v) => money(v)} />
              <Tooltip cursor={{ fill: "rgba(171,31,16,0.05)" }} content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const w = payload[0].payload;
                return (
                  <TipBox title={`${w.label}${w.partial ? ` · ${w.days} days` : ""}`}>
                    <TipRow color={C1} label="Spend" value={money(w.spend)} />
                    <TipRow color={C2} label="Revenue" value={w.revenue == null ? NA_TEXT : money(w.revenue)} />
                    <TipRow label="ROAS" value={w.revenue == null ? NA_TEXT : fmtRoas(w.roas)} />
                    <TipRow label="Purchases" value={w.purchases == null ? NA_TEXT : fmtInt(w.purchases)} />
                  </TipBox>
                );
              }} />
              <Bar dataKey="spend" fill={C1} radius={[4, 4, 0, 0]} maxBarSize={28} />
              <Bar dataKey="revenue" fill={C2} radius={[4, 4, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
          <div className="m-scroll-x" style={{ overflow: "auto", borderRadius: 12, border: "1px solid rgba(171,31,16,0.08)", background: "rgba(255,255,255,0.6)" }}>
            <table className="ma">
              <thead>
                <tr><th className="l name">Week</th><th>Spend</th><th>Revenue</th><th>ROAS</th><th>Purchases</th><th>CPC</th><th>CTR</th></tr>
              </thead>
              <tbody>
                {weeks.map((w) => (
                  <tr key={w.from}>
                    <td className="l name">
                      <div style={{ fontWeight: 600 }}>{w.label}</div>
                      {w.partial && <div style={{ fontSize: 11, color: "#9b8b88" }}>partial · {w.days} day{w.days === 1 ? "" : "s"}</div>}
                    </td>
                    <td>{cell(money(w.spend), <Ch v={w.ch.spend} neutral />)}</td>
                    <td>{cell(notReported(w, "revenue") ? <NA /> : money(w.revenue), <Ch v={w.ch.revenue} />)}</td>
                    <td>{cell(<RoasValue row={w} {...roasProps} />, <Ch v={w.ch.roas} />)}</td>
                    <td>{cell(notReported(w, "purchases") ? <NA /> : fmtInt(w.purchases), <Ch v={w.ch.purchases} />)}</td>
                    <td>{cell(money(w.cpc, 2), <Ch v={w.ch.cpc} lowerIsBetter />)}</td>
                    <td>{cell(fmtPct(w.ctr), <Ch v={w.ch.ctr} />)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : <Empty />}
    </Section>
  );
}

const axisProps = { tick: { fontSize: 11, fill: "#7b6b6b" }, tickLine: false, axisLine: false };

// ── per day P&L ──
// Revenue: the hand-entered actual revenue (Razorpay + App). Cuts: Razorpay − 18% GST; App − 18% GST, then a further
// 15% (app store) on what's left. Spend: Meta spend for the day, as reported. Fixed costs: the monthly total spread
// evenly over the days of that month. Covers every day from the first one with actual revenue entered up to the
// latest day with any data, so new revenue entries and Meta refreshes extend it on their own.
const PNL = {
  gstPct: 18,          // taken off Razorpay and App revenue
  appStorePct: 15,     // taken off App revenue after GST
  fixedMonthly: [      // ₹ per month
    ["AWS", 26000], ["Dhruvi salary", 50000], ["Riddhi salary", 26000], ["Aastha salary", 22000],
  ],
};
const PNL_FIXED_MONTH = PNL.fixedMonthly.reduce((t, [, v]) => t + v, 0);
const daysInMonth = (d) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate();
const pnlNet = (razorpay, app) => {
  const keep = 1 - PNL.gstPct / 100;
  return razorpay * keep + app * keep * (1 - PNL.appStorePct / 100);
};

function buildPnl(snap, actualDays) {
  const entered = Object.keys(actualDays || {}).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (!entered.length) return null;
  const spendBy = {};
  for (const r of snap.daily) spendBy[r.date] = (spendBy[r.date] || 0) + (r.spend || 0);
  const metaFrom = snap.compareSince || snap.since, metaTo = snap.until; // days the Meta snapshot covers
  const first = entered[0];
  const last = [entered[entered.length - 1], metaTo].filter(Boolean).sort().pop();
  const rows = [];
  const tot = { days: 0, gross: 0, razorpay: 0, app: 0, cuts: 0, net: 0, spend: 0, fixed: 0, profit: 0, profitDays: 0 };
  let cum = 0;
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const e = actualDays[d];
    const hasMeta = d >= metaFrom && d <= metaTo;
    const spend = hasMeta ? spendBy[d] || 0 : null;
    const fixed = PNL_FIXED_MONTH / daysInMonth(d);
    const razorpay = e ? e.razorpay || 0 : null, app = e ? e.app || 0 : null;
    const gross = e ? razorpay + app : null;
    const net = e ? pnlNet(razorpay, app) : null;
    const complete = !!e && spend != null;
    const profit = complete ? net - spend - fixed : null;
    if (complete) {
      cum += profit;
      tot.days++; tot.gross += gross; tot.razorpay += razorpay; tot.app += app; tot.net += net; tot.cuts += gross - net;
      tot.spend += spend; tot.fixed += fixed; tot.profit += profit; if (profit >= 0) tot.profitDays++;
    }
    rows.push({ date: d, razorpay, app, gross, net, cuts: e ? gross - net : null, spend, fixed, profit, complete,
      cum: complete ? cum : null, missing: !e ? "revenue" : spend == null ? "meta" : null });
  }
  return { rows, tot, first, last, chart: rows.filter((r) => r.complete).map((r) => ({ date: r.date, profit: Math.round(r.profit), cum: Math.round(r.cum) })) };
}

function DailyPnl({ snap, actualDays, money }) {
  const data = useMemo(() => buildPnl(snap, actualDays), [snap, actualDays]);
  const fixedList = PNL.fixedMonthly.map(([k, v]) => `${k} ${money(v)}`).join(" + ");
  const sub = `Revenue is the actual revenue you enter above (Razorpay + App). Cuts: Razorpay − ${PNL.gstPct}% GST; App − ${PNL.gstPct}% GST, then − ${PNL.appStorePct}% of what's left. Spend is Meta spend for the day. Fixed costs: ${fixedList} = ${money(PNL_FIXED_MONTH)} a month, spread over the days of each month. Grows on its own as you enter revenue and refresh Meta.`;
  if (!data) return <Section title="Per day P&L" sub={sub}><Empty>Enter actual revenue for a day above to start the P&L.</Empty></Section>;
  const { rows, tot, chart } = data;
  const pl = (v) => (v == null ? "—" : <span style={{ color: v >= 0 ? GOOD : BAD, fontWeight: 700 }}>{v >= 0 ? "" : "−"}{money(Math.abs(v))}</span>);
  const newestFirst = [...rows].reverse();
  const incomplete = rows.length - tot.days;
  return (
    <Section title="Per day P&L" sub={sub}>
      <div className="ma-grid-4">
        <Stat label="Profit / loss" value={pl(tot.profit)} sub={`${tot.days} day${tot.days === 1 ? "" : "s"} · ${tot.profitDays} in profit · avg ${tot.days ? money(tot.profit / tot.days) : "—"}/day`} />
        <Stat label="Gross revenue" value={money(tot.gross)} sub={`Razorpay ${money(tot.razorpay)} · App ${money(tot.app)}`} />
        <Stat label="Revenue after cuts" value={money(tot.net)} sub={`${money(tot.cuts)} taken off (GST + app store)`} />
        <Stat label="Costs" value={money(tot.spend + tot.fixed)} sub={`Meta spend ${money(tot.spend)} · fixed ${money(tot.fixed)}`} />
      </div>
      {incomplete > 0 && (
        <div style={{ fontSize: 12.5, color: WARN, fontWeight: 600 }}>
          {incomplete} day{incomplete === 1 ? "" : "s"} left out of the totals: no actual revenue entered, or outside the Meta data. They fill in when you add the numbers or refresh Meta.
        </div>
      )}
      {chart.length > 0 && (
        <>
          <Legend><LegendDot color={GOOD} label="Profit" bar /><LegendDot color={BAD} label="Loss" bar /></Legend>
          <ResponsiveContainer width="100%" height={230}>
            <BarChart data={chart} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
              <XAxis dataKey="date" tickFormatter={(d) => fmtDay(d)} {...axisProps} minTickGap={18} />
              <YAxis {...axisProps} width={64} tickFormatter={(v) => money(v)} />
              <ReferenceLine y={0} stroke="rgba(0,0,0,0.25)" />
              <Tooltip cursor={{ fill: "rgba(171,31,16,0.05)" }} content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const r = rows.find((x) => x.date === payload[0].payload.date);
                return (
                  <TipBox title={fmtDay(r.date, { weekday: "short", day: "numeric", month: "short" })}>
                    <TipRow label="Gross revenue" value={money(r.gross)} />
                    <TipRow label="After cuts" value={money(r.net)} />
                    <TipRow color={C1} label="Meta spend" value={money(r.spend)} />
                    <TipRow label="Fixed costs" value={money(r.fixed)} />
                    <TipRow color={r.profit >= 0 ? GOOD : BAD} label="Profit / loss" value={money(r.profit)} />
                    <TipRow label="Running total" value={money(r.cum)} />
                  </TipBox>
                );
              }} />
              <Bar dataKey="profit" radius={[3, 3, 0, 0]} maxBarSize={22}>
                {chart.map((r) => <Cell key={r.date} fill={r.profit >= 0 ? GOOD : BAD} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </>
      )}
      <div className="m-scroll-x" style={{ overflow: "auto", maxHeight: 420, borderRadius: 12, border: "1px solid rgba(171,31,16,0.08)", background: "rgba(255,255,255,0.6)" }}>
        <table className="ma">
          <thead>
            <tr><th className="l name">Day</th><th>Fixed costs</th><th>Meta spend</th><th>Gross revenue</th><th>After cuts</th><th>Profit / loss</th><th>Running total</th></tr>
          </thead>
          <tbody>
            {newestFirst.map((r) => (
              <tr key={r.date} style={r.complete ? undefined : { color: "#9b8b88" }}>
                <td className="l name">
                  <div style={{ fontWeight: 600 }}>{fmtDay(r.date, { weekday: "short", day: "numeric", month: "short" })}</div>
                  {r.missing && <div style={{ fontSize: 11, color: WARN }}>{r.missing === "revenue" ? "actual revenue not entered" : "no Meta data for this day"}</div>}
                </td>
                <td>{money(r.fixed)}</td>
                <td>{r.spend == null ? "—" : money(r.spend)}</td>
                <td>{r.gross == null ? "—" : <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}><span>{money(r.gross)}</span><span style={{ fontSize: 11, color: "#9b8b88" }}>RP {money(r.razorpay)} · App {money(r.app)}</span></div>}</td>
                <td>{r.net == null ? "—" : <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}><span>{money(r.net)}</span><span style={{ fontSize: 11, color: "#9b8b88" }}>− {money(r.cuts)}</span></div>}</td>
                <td>{pl(r.profit)}</td>
                <td>{pl(r.cum)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function TimeOfDay({ hours, money, tz }) {
  const hasData = hours.some((h) => h.spend > 0);
  const cheap = hours.filter((h) => h.cheap).sort((a, b) => a.cpp - b.cpp);
  const buysReported = listReports(hours, "purchases");
  const visitsReported = listReports(hours, "linkClicks") || listReports(hours, "lpv");
  const noBuys = <Empty>Meta didn't report purchases by hour for this range.</Empty>;
  return (
    <Section title="Time of day" sub={`Ad-driven visitors only — people who came from these Meta ads, not all website visitors. Hours are in ${tz}.`}>
      {!hasData ? <Empty /> : (
        <>
          <div style={{ fontSize: 12, color: "#7b6b6b", background: "rgba(0,0,0,0.03)", borderRadius: 10, padding: "8px 11px" }}>
            Meta reports hourly results by the hour the ad was <b>shown</b>. A purchase is counted at the hour of the ad impression, which isn't
            necessarily when the payment happened.
          </div>
          <div className="ma-grid-2">
            <MiniChart title="When people visit" sub="Link clicks and landing page views by hour">
              <Legend><LegendDot color={C1} label="Link clicks" /><LegendDot color={C2} label="Landing page views" /></Legend>
              {!visitsReported ? <Empty>Meta didn't report clicks by hour for this range.</Empty> : (
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={hours} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
                  <XAxis dataKey="hour" {...axisProps} interval={3} tickFormatter={(h) => `${h}h`} />
                  <YAxis {...axisProps} width={44} />
                  <Tooltip content={<HourTip money={money} rows={[["linkClicks", "Link clicks", C1], ["lpv", "Landing page views", C2]]} />} />
                  <Line type="monotone" dataKey="linkClicks" stroke={C1} strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="lpv" stroke={C2} strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>)}
            </MiniChart>
            <MiniChart title="Cheapest hours" sub={`Cost per purchase by hour (hours with ${RULES.minHourPurchases}+ purchases). Darker = the ${RULES.cheapestHours} cheapest.`}>
              {!buysReported ? noBuys : (
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={hours} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
                  <XAxis dataKey="hour" {...axisProps} interval={3} tickFormatter={(h) => `${h}h`} />
                  <YAxis {...axisProps} width={52} tickFormatter={(v) => money(v)} />
                  <Tooltip cursor={{ fill: "rgba(171,31,16,0.05)" }} content={<HourTip money={money} rows={[["cpp", "Cost per purchase", C1, true], ["purchases", "Purchases"], ["spend", "Spend", null, true]]} />} />
                  <Bar dataKey="cpp" radius={[4, 4, 0, 0]} maxBarSize={14}>
                    {hours.map((h) => <Cell key={h.hour} fill={h.cheap ? C1 : "rgba(42,120,214,0.35)"} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>)}
              {buysReported && cheap.length > 0 && (
                <div style={{ fontSize: 12.5, color: "#374151" }}>
                  Cheapest: {cheap.map((h) => `${h.label} (${money(h.cpp)})`).join(" · ")}
                </div>
              )}
            </MiniChart>
            <MiniChart title="When people buy · purchases" sub="Purchases by hour of the ad impression">
              {!buysReported ? noBuys : (
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={hours} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
                  <XAxis dataKey="hour" {...axisProps} interval={3} tickFormatter={(h) => `${h}h`} />
                  <YAxis {...axisProps} width={44} allowDecimals={false} />
                  <Tooltip cursor={{ fill: "rgba(171,31,16,0.05)" }} content={<HourTip money={money} rows={[["purchases", "Purchases", C1], ["revenue", "Purchase value", null, true]]} />} />
                  <Bar dataKey="purchases" fill={C1} radius={[4, 4, 0, 0]} maxBarSize={14} />
                </BarChart>
              </ResponsiveContainer>)}
            </MiniChart>
            <MiniChart title="When people buy · purchase value" sub="Purchase value by hour of the ad impression">
              {!buysReported ? noBuys : (
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={hours} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
                  <XAxis dataKey="hour" {...axisProps} interval={3} tickFormatter={(h) => `${h}h`} />
                  <YAxis {...axisProps} width={52} tickFormatter={(v) => money(v)} />
                  <Tooltip cursor={{ fill: "rgba(171,31,16,0.05)" }} content={<HourTip money={money} rows={[["revenue", "Purchase value", C2, true], ["purchases", "Purchases"]]} />} />
                  <Bar dataKey="revenue" fill={C2} radius={[4, 4, 0, 0]} maxBarSize={14} />
                </BarChart>
              </ResponsiveContainer>)}
            </MiniChart>
          </div>
        </>
      )}
    </Section>
  );
}

function HourTip({ active, payload, rows, money }) {
  if (!active || !payload?.length) return null;
  const h = payload[0].payload;
  return (
    <TipBox title={`${h.label} – ${String(h.hour).padStart(2, "0")}:59`}>
      {rows.map(([k, label, color, isMoney]) => <TipRow key={k} color={color} label={label} value={notReported(h, k) ? NA_TEXT : isMoney ? money(h[k]) : fmtInt(h[k])} />)}
    </TipBox>
  );
}

function DayOfWeek({ weekdays, money }) {
  const hasData = weekdays.some((d) => d.spend > 0);
  const counts = weekdays.map((d) => `${d.name} ×${d.count}`).join(", ");
  const tip = (rows) => ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const d = payload[0].payload;
    return (
      <TipBox title={`${d.name} · average of ${d.count} day${d.count === 1 ? "" : "s"}`}>
        {rows.map(([k, label, color, f]) => <TipRow key={k} color={color} label={label} value={f(d[k])} />)}
      </TipBox>
    );
  };
  const bars = (key, color, fmt, rows) => (
    <ResponsiveContainer width="100%" height={170}>
      <BarChart data={weekdays} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
        <XAxis dataKey="name" {...axisProps} />
        <YAxis {...axisProps} width={52} tickFormatter={fmt} />
        <Tooltip cursor={{ fill: "rgba(171,31,16,0.05)" }} content={tip(rows)} />
        {key === "roas" && <ReferenceLine y={RULES.roasTarget} stroke={GOOD} strokeDasharray="5 4" />}
        <Bar dataKey={key} fill={color} radius={[4, 4, 0, 0]} maxBarSize={30} />
      </BarChart>
    </ResponsiveContainer>
  );
  return (
    <Section title="Day of week" sub={`Average per weekday in this range (${counts}) — not totals, since a range can hold more of some weekdays than others.`}>
      {!hasData ? <Empty /> : (
        <>
          <MiniChart title="Visits" sub="Average link clicks and landing page views per weekday (ad-driven visitors only)">
            <Legend><LegendDot color={C1} label="Link clicks" bar /><LegendDot color={C2} label="Landing page views" bar /></Legend>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={weekdays} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
                <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
                <XAxis dataKey="name" {...axisProps} />
                <YAxis {...axisProps} width={44} />
                <Tooltip cursor={{ fill: "rgba(171,31,16,0.05)" }} content={tip([["linkClicks", "Link clicks", C1, fmtNum1], ["lpv", "Landing page views", C2, fmtNum1]])} />
                <Bar dataKey="linkClicks" fill={C1} radius={[4, 4, 0, 0]} maxBarSize={24} />
                <Bar dataKey="lpv" fill={C2} radius={[4, 4, 0, 0]} maxBarSize={24} />
              </BarChart>
            </ResponsiveContainer>
          </MiniChart>
          <div className="ma-grid-3">
            <MiniChart title="Purchases" sub="Average per weekday">
              {bars("purchases", C1, (v) => fmtNum1(v), [["purchases", "Purchases", C1, fmtNum1], ["spend", "Spend", null, (v) => money(v)]])}
            </MiniChart>
            <MiniChart title="Revenue" sub="Average per weekday">
              {bars("revenue", C2, (v) => money(v), [["revenue", "Revenue", C2, (v) => money(v)], ["spend", "Spend", null, (v) => money(v)]])}
            </MiniChart>
            <MiniChart title="ROAS" sub={`Total revenue ÷ spend for that weekday · dashed = ${RULES.roasTarget}`}>
              {bars("roas", C_INK, (v) => (v == null ? "" : v.toFixed(1)), [["roas", "ROAS", C_INK, fmtRoas], ["revenue", "Avg revenue", null, (v) => money(v)]])}
            </MiniChart>
          </div>
        </>
      )}
    </Section>
  );
}

function MiniChart({ title, sub, children }) {
  return (
    <div style={{ background: "rgba(255,255,255,0.55)", borderRadius: 14, padding: "12px 12px 8px", display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
      <div>
        <div style={{ fontSize: 13, fontWeight: 700, color: "#1a0a09" }}>{title}</div>
        {sub && <div style={{ fontSize: 11.5, color: "#9b8b88" }}>{sub}</div>}
      </div>
      {children}
    </div>
  );
}

// What's working / what's not for one range, campaigns and ads, same rules. CTR change compares with the
// previous period of the same length; frequency is Meta's, so fatigue shows only where Meta reports it.
function buildVerdicts(snap, range, money) {
  const isCur = (d) => d >= range.since && d <= range.until;
  const isPrev = (d) => d >= range.prevSince && d <= range.prevUntil;
  const cur = empty();
  const ctrIn = { cur: { ad: {}, campaign: {} }, prev: { ad: {}, campaign: {} } };
  for (const r of snap.daily) {
    const p = isCur(r.date) ? "cur" : isPrev(r.date) ? "prev" : null;
    if (!p) continue;
    if (p === "cur") addInto(cur, r);
    for (const [lvl, id] of [["ad", r.ad_id], ["campaign", snap.ads?.[r.ad_id]?.campaign_id]]) {
      const x = (ctrIn[p][lvl][id] ||= { c: 0, i: 0 });
      x.c += r.clicks; x.i += r.impressions;
    }
  }
  const avgCpp = withMetrics(cur).cpp;
  const ctrOf = (x) => (x && x.i > 0 ? (x.c / x.i) * 100 : null);
  const nw = RULES.notWorking, w = RULES.working, f = RULES.fatigue;
  const out = {};
  for (const lvl of ["campaign", "ad"]) {
    const rows = entityRows(snap, range, lvl).filter((r) => r.spend > 0 || r.impressions > 0).map((r) => {
      const m = withMetrics(r);
      const before = ctrOf(ctrIn.prev[lvl][r.id]);
      const now = ctrOf(ctrIn.cur[lvl][r.id]) ?? m.ctr;
      return { ...m, ctrBefore: before, ctrChangePct: before && now != null ? ((now - before) / before) * 100 : null };
    });
    const working = [], notWorking = [], fatigue = [];
    for (const a of rows) {
      const p = `${a.purchases} purchase${a.purchases === 1 ? "" : "s"}`;
      if (a.spend > nw.zeroPurchaseSpend && a.purchases === 0) notWorking.push({ ...a, reason: `${money(a.spend)} spent, 0 purchases` });
      else if (a.spend >= nw.minSpendForRoas && a.roas != null && a.roas < nw.maxRoas) notWorking.push({ ...a, reason: `ROAS ${fmtRoas(a.roas)} on ${money(a.spend)} spent (${p})` });
      else if (a.roas != null && a.roas >= w.minRoas && a.purchases > 0 && a.spend >= RULES.lowDataSpend) working.push({ ...a, reason: `ROAS ${fmtRoas(a.roas)} on ${money(a.spend)} spent · ${p}` });
      else if (a.cpp != null && avgCpp != null && a.cpp < avgCpp && a.spend >= w.cheapCppMinSpend) working.push({ ...a, reason: `${money(a.cpp)} per purchase vs ${money(avgCpp)} average · ${money(a.spend)} spent` });
      if (a.frequency > f.minFrequency && a.ctrChangePct != null && a.ctrChangePct <= -f.minCtrDropPct) {
        fatigue.push({ ...a, reason: `Frequency ${a.frequency.toFixed(1)}, CTR ${fmtPct(a.ctr)} (was ${fmtPct(a.ctrBefore)})` });
      }
    }
    working.sort((a, b) => b.spend - a.spend);
    notWorking.sort((a, b) => b.spend - a.spend);
    fatigue.sort((a, b) => b.frequency - a.frequency);
    out[lvl] = { working, notWorking, fatigue };
  }
  return out;
}

const VERDICT_WINDOWS = [["picked", "Range above"], ["3", "3 d"], ["7", "7 d"], ["14", "14 d"], ["30", "30 d"]];

function WhatsWorking({ snap, money, picked }) {
  const [level, setLevel] = useState("campaign");
  const [win, setWin] = useState("picked"); // "picked" = the range chosen at the top of the page
  // 3 / 7 / 14 / 30 days end on the last day in the data, like the presets at the top
  const range = useMemo(() => (win === "picked" ? picked : computeRange(`${win}d`, null, null, snap.until)), [win, picked, snap.until]);
  const verdicts = useMemo(() => buildVerdicts(snap, range, money), [snap, range, money]);
  const v = verdicts[level];
  const noun = level === "ad" ? "ads" : "campaigns";
  const noFreq = win !== "picked" ? !snap.totals?.[`${win}d`] : !snap.totals?.[picked.preset];
  return (
    <Section title="What's working · what's not"
      sub={`${level === "ad" ? "Ads" : "Campaigns"} with delivery from ${fmtDay(range.since)} to ${fmtDay(range.until)}${win === "picked" ? " (the range picked above)" : ` (last ${win} days)`}, judged by Meta's revenue and purchases.${noFreq ? " Meta doesn't report frequency for this range, so nothing shows as getting tired." : ""}`}
      right={(
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
          <Segmented value={win} onChange={setWin} options={VERDICT_WINDOWS} />
          <Segmented value={level} onChange={setLevel} options={[["campaign", "Campaigns"], ["ad", "Ads"]]} />
        </div>
      )}>
      <div className="ma-grid-3">
        <Verdict title="✓ Working well" color={GOOD} bg="rgba(22,163,74,0.08)" items={v.working} noun={noun}
          rule={`ROAS ≥ ${RULES.working.minRoas}, or cost per purchase below average with ${money(RULES.working.cheapCppMinSpend)}+ spent`} />
        <Verdict title="✕ Not working" color={BAD} bg="rgba(220,38,38,0.07)" items={v.notWorking} noun={noun}
          rule={`Over ${money(RULES.notWorking.zeroPurchaseSpend)} spent with 0 purchases, or ROAS below ${RULES.notWorking.maxRoas}`} />
        <Verdict title="⚠ Getting tired" color={WARN} bg="rgba(217,119,6,0.09)" items={v.fatigue} noun={noun}
          rule={`Frequency above ${RULES.fatigue.minFrequency} and CTR down ${RULES.fatigue.minCtrDropPct}%+ vs the previous period`} />
      </div>
    </Section>
  );
}

function Verdict({ title, color, bg, items, rule, noun = "ads" }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 6);
  return (
    <div style={{ ...GL.card, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
      <div>
        <div style={{ fontSize: 14, fontWeight: 800, color }}>{title} <span style={{ color: "#9b8b88", fontWeight: 600 }}>({items.length})</span></div>
        <div style={{ fontSize: 11.5, color: "#9b8b88", marginTop: 2 }}>{rule}</div>
      </div>
      {items.length === 0 && <div style={{ fontSize: 13, color: "#9b8b88" }}>No {noun} here right now.</div>}
      {shown.map((a) => (
        <div key={a.id} style={{ background: bg, borderRadius: 10, padding: "8px 10px", minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: "#1a0a09", overflowWrap: "anywhere" }}>{a.name}</div>
          <div style={{ fontSize: 12.5, color: "#374151", marginTop: 2 }}>{a.reason}</div>
        </div>
      ))}
      {items.length > 6 && (
        <button onClick={() => setAll((v) => !v)}
          style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: 12, fontWeight: 600, color: "#ab1f10", alignSelf: "flex-start" }}>
          {all ? "Show less" : `Show all ${items.length}`}
        </button>
      )}
    </div>
  );
}

// Region: Meta doesn't report conversions by region, so it shows click performance instead.
// Any other breakdown whose purchases Meta didn't report falls back to the same view.
function Breakdown({ title, list = [], money, limit, clicksOnly }) {
  const data = limit ? list.slice(0, limit) : list;
  const max = Math.max(1, ...data.map((x) => x.spend));
  const totalSpend = list.reduce((s, x) => s + x.spend, 0);
  const clicks = clicksOnly || (list.length > 0 && !listReports(list, "purchases"));
  const th = (label, left, extra) => <th style={{ textAlign: left ? "left" : "right", padding: 6, ...extra }}>{label}</th>;
  const td = (v, extra) => <td style={{ padding: 7, textAlign: "right", color: "#1a0a09", whiteSpace: "nowrap", ...extra }}>{v}</td>;
  const sub = [
    clicks ? "Meta doesn't report purchases by " + title.toLowerCase() + ". Showing click performance instead." : null,
    limit && list.length > limit ? `Top ${limit} of ${list.length} by spend` : "By spend",
  ].filter(Boolean).join(" · ");
  return (
    <Section title={`By ${title.toLowerCase()}`} sub={sub}>
      {data.length ? (
        <div className="m-scroll-x" style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
            <thead>
              <tr style={{ fontSize: 11, fontWeight: 700, color: "#7b6b6b", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                {th(title, true, { paddingLeft: 0 })}
                {th("Spend", true, { width: clicks ? "30%" : "38%" })}
                {clicks ? <>{th("Link clicks")}{th("CTR")}{th("CPC")}{th("% spend")}</> : <>{th("Purch.")}{th("ROAS")}</>}
              </tr>
            </thead>
            <tbody>
              {data.map((x) => (
                <tr key={x.key} style={{ borderTop: "1px solid rgba(171,31,16,0.06)" }}>
                  <td style={{ padding: "7px 6px 7px 0", color: "#1a0a09", textTransform: "capitalize", minWidth: 90 }}>{x.key}</td>
                  <td style={{ padding: 7 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <div style={{ flex: 1, minWidth: 40, height: 8, borderRadius: 4, background: "rgba(0,0,0,0.05)" }}>
                        <div style={{ width: `${(x.spend / max) * 100}%`, height: "100%", borderRadius: 4, background: C1 }} />
                      </div>
                      <span style={{ whiteSpace: "nowrap", color: "#1a0a09", minWidth: 58, textAlign: "right" }}>{money(x.spend)}</span>
                    </div>
                  </td>
                  {clicks ? (
                    <>
                      {td(notReported(x, "linkClicks") ? <NA /> : fmtInt(x.linkClicks))}
                      {td(notReported(x, "linkCtr") ? <NA /> : fmtPct(x.linkCtr))}
                      {td(notReported(x, "linkCpc") ? <NA /> : money(x.linkCpc, 2))}
                      {td(fmtPct(totalSpend ? (x.spend / totalSpend) * 100 : null, 1))}
                    </>
                  ) : (
                    <>
                      {td(notReported(x, "purchases") ? <NA /> : fmtInt(x.purchases))}
                      {td(<RoasValue row={x} {...roasProps} />)}
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Empty />}
      {clicks && data.length > 0 && <div style={{ fontSize: 11.5, color: "#9b8b88" }}>CTR and CPC here are for link clicks.</div>}
    </Section>
  );
}

function DayTooltip({ active, payload, label, money }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  return (
    <TipBox title={<>{fmtDay(label, { weekday: "short", day: "numeric", month: "short" })}{r.settling && <span style={{ color: WARN, fontWeight: 600 }}> · still settling</span>}</>}>
      <TipRow color={C1} label="Spend" value={money(r.spend)} />
      <TipRow color={C2} label="Revenue" value={r.revenue == null ? NA_TEXT : money(r.revenue)} />
      <TipRow color={C_INK} label="ROAS" value={r.revenue == null ? NA_TEXT : fmtRoas(r.roas)} />
      {r.actual != null && (
        <>
          <TipRow color={C_ACT} label="Actual revenue" value={money(r.actual)} />
          <TipRow label="· Razorpay / App" value={`${money(r.razorpay)} / ${money(r.app)}`} />
          <TipRow color={C_ACT} label="True ROAS" value={fmtRoas(r.trueRoas)} />
        </>
      )}
      <div style={{ color: "#7b6b6b", fontSize: 12, marginTop: 4 }}>{r.purchases == null ? `Purchases ${NA_TEXT}` : `${r.purchases} purchase${r.purchases === 1 ? "" : "s"}`}</div>
    </TipBox>
  );
}

// ── actual revenue (Razorpay + App), entered by hand per day and saved in S3 ──
function useActualRevenue(enabled) {
  const [days, setDays] = useState({});
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) return;
    (async () => {
      try {
        const r = await fetch(`/api/meta-ads/revenue?t=${Date.now()}`, { cache: "no-store" });
        const j = await r.json();
        if (j.error) throw new Error(j.error);
        setDays(j.days || {});
      } catch (e) {
        setError(e?.message || "Could not load saved revenue");
      } finally {
        setLoaded(true);
      }
    })();
  }, [enabled]);
  const call = useCallback(async (init, url = "/api/meta-ads/revenue") => {
    const r = await fetch(url, init);
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || "Request failed");
    setDays(j.days || {});
  }, []);
  const save = useCallback((date, razorpay, app) => call({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date, razorpay, app }) }), [call]);
  const remove = useCallback((date) => call({ method: "DELETE" }, `/api/meta-ads/revenue?date=${encodeURIComponent(date)}`), [call]);
  return { days, loaded, error, save, remove };
}

function ActualRevenue({ view, actual, money }) {
  const today = istToday();
  const [date, setDate] = useState(() => addDays(istToday(), -1));
  const [rz, setRz] = useState("");
  const [app, setApp] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const existing = actual.days[date];

  // picking a date fills in what's already saved for it
  useEffect(() => {
    const e = actual.days[date];
    setRz(e ? String(e.razorpay) : "");
    setApp(e ? String(e.app) : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, actual.loaded]);

  const valid = (v) => v === "" || (Number.isFinite(Number(v)) && Number(v) >= 0);
  const canSave = date && date <= today && (rz !== "" || app !== "") && valid(rz) && valid(app) && !busy;
  const run = async (fn, ok) => {
    setBusy(true); setMsg("");
    try { await fn(); setMsg(`✓ ${ok}`); } catch (e) { setMsg(e?.message || "Something went wrong"); } finally { setBusy(false); }
  };
  const onSave = () => run(() => actual.save(date, rz === "" ? 0 : Number(rz), app === "" ? 0 : Number(app)),
    `Saved ${fmtDay(date)}${date < view.since || date > view.until ? " (outside the range you're viewing)" : ""}`);
  const onDelete = (d) => { if (window.confirm(`Delete the revenue saved for ${fmtDay(d)}?`)) run(() => actual.remove(d), `Deleted ${fmtDay(d)}`); };
  const edit = (d) => { setDate(d); setMsg(""); };

  const a = view.actual;
  const tone = (v) => (v == null ? "#1a0a09" : v >= RULES.roasTarget ? GOOD : v < RULES.notWorking.maxRoas ? BAD : "#1a0a09");
  const typed = (rz === "" ? 0 : Number(rz) || 0) + (app === "" ? 0 : Number(app) || 0);
  const lbl = { fontSize: 11, fontWeight: 700, color: "#7b6b6b", textTransform: "uppercase", letterSpacing: "0.04em" };

  return (
    <Section title="Actual revenue · Razorpay + App"
      sub="Meta doesn't attribute every payment. Enter the full Razorpay and app revenue for a day. The page compares it with Meta's revenue and works out the true ROAS. This is an overall number: the extra revenue can't be traced to an ad, so ad and campaign ROAS stay Meta-only.">
      {/* entry */}
      <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap", background: "rgba(124,58,237,0.05)", borderRadius: 12, padding: "12px 14px" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={lbl}>Date</span>
          <input type="date" value={date} max={today} onChange={(e) => { setDate(e.target.value); setMsg(""); }} style={GL.input} />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={lbl}>Razorpay revenue (₹)</span>
          <input type="number" inputMode="decimal" min="0" step="any" value={rz} placeholder="0" onChange={(e) => setRz(e.target.value)} style={{ ...GL.input, width: 160 }} />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={lbl}>App revenue (₹)</span>
          <input type="number" inputMode="decimal" min="0" step="any" value={app} placeholder="0" onChange={(e) => setApp(e.target.value)} style={{ ...GL.input, width: 160 }} />
        </label>
        <button className="th-btn-outline" style={{ ...GL.btnOutline, opacity: canSave ? 1 : 0.5 }} disabled={!canSave} onClick={onSave}>
          {busy ? "Saving…" : existing ? "Update day" : "Save day"}
        </button>
        <div style={{ fontSize: 12.5, color: "#374151", paddingBottom: 8 }}>
          Total <b>{money(typed)}</b>
          {existing && <span style={{ color: "#9b8b88" }}> · already saved for this day{existing.by ? ` by ${existing.by}` : ""}, saving replaces it</span>}
        </div>
      </div>
      {(msg || actual.error) && (
        <div style={{ fontSize: 13, fontWeight: 600, color: msg.startsWith("✓") ? GOOD : "#c0392b" }}>{msg || actual.error}</div>
      )}

      {/* range summary */}
      {a.days === 0 ? (
        <Empty>No actual revenue entered for any day in this range yet.</Empty>
      ) : (
        <>
          <div style={{ fontSize: 12.5, color: a.days < a.rangeDays ? WARN : "#374151", fontWeight: 600 }}>
            Entered for {a.days} of {a.rangeDays} day{a.rangeDays === 1 ? "" : "s"} in this range
            {a.days < a.rangeDays && ". The numbers below cover only those days (spend and Meta revenue included), so they compare like for like"}
          </div>
          <div className="ma-grid-4">
            <Stat label="Actual revenue" value={money(a.total)} sub={`Razorpay ${money(a.razorpay)} · App ${money(a.app)}`} />
            <Stat label="Meta-attributed" value={a.meta == null ? <NA /> : money(a.meta)}
              sub={a.meta == null ? NA_TEXT : a.total > 0 ? `${fmtPct((a.meta / a.total) * 100, 0)} of actual revenue` : "same days"} />
            <Stat label="Unattributed" value={a.unattributed == null ? <NA /> : money(a.unattributed)}
              sub={a.unattributed == null ? NA_TEXT : a.unattributed < 0 ? "Meta reported more than the actual revenue" : "actual − Meta, not linked to any ad"} />
            <Stat label="True ROAS" value={<span style={{ color: tone(a.trueRoas) }}>{fmtRoas(a.trueRoas)}</span>}
              sub={<>Actual ÷ {money(a.spend)} spend · Meta ROAS {fmtRoas(a.metaRoas)} · target {RULES.roasTarget}</>}
              bar={a.trueRoas == null ? null : <TargetBar value={a.trueRoas} target={RULES.roasTarget} />} />
          </div>
          <div className="m-scroll-x" style={{ overflow: "auto", maxHeight: 360, borderRadius: 12, border: "1px solid rgba(171,31,16,0.08)", background: "rgba(255,255,255,0.6)" }}>
            <table className="ma">
              <thead>
                <tr><th className="l name">Day</th><th>Razorpay</th><th>App</th><th>Actual</th><th>Meta revenue</th><th>Unattributed</th><th>Spend</th><th>True ROAS</th><th>Meta ROAS</th><th></th></tr>
              </thead>
              <tbody>
                {a.rows.map((r) => (
                  <tr key={r.date}>
                    <td className="l name"><div style={{ fontWeight: 600 }}>{fmtDay(r.date, { weekday: "short", day: "numeric", month: "short" })}</div>
                      {r.by && <div style={{ fontSize: 11, color: "#9b8b88" }}>by {r.by}</div>}</td>
                    <td>{money(r.razorpay)}</td>
                    <td>{money(r.app)}</td>
                    <td style={{ fontWeight: 700 }}>{money(r.total)}</td>
                    <td>{r.meta == null ? <NA /> : money(r.meta)}</td>
                    <td>{r.unattributed == null ? <NA /> : money(r.unattributed)}</td>
                    <td>{money(r.spend)}</td>
                    <td style={{ color: tone(r.trueRoas), fontWeight: 700 }}>{fmtRoas(r.trueRoas)}</td>
                    <td>{fmtRoas(r.metaRoas)}</td>
                    <td>
                      <button onClick={() => edit(r.date)} style={linkBtn}>Edit</button>
                      <button onClick={() => onDelete(r.date)} disabled={busy} style={{ ...linkBtn, color: "#9b8b88" }}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Section>
  );
}
const linkBtn = { background: "none", border: "none", padding: "0 4px", cursor: "pointer", fontSize: 12, fontWeight: 600, color: "#ab1f10" };

function Stat({ label, value, sub, bar }) {
  return (
    <div style={{ background: "rgba(255,255,255,0.55)", borderRadius: 14, padding: "12px 14px", minWidth: 0 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: "#7b6b6b", textTransform: "uppercase", letterSpacing: "0.05em" }}>{label}</div>
      <div className="kpi-value" style={{ fontSize: 24, fontWeight: 800, color: "#1a0a09", margin: "4px 0 2px", overflowWrap: "anywhere" }}>{value}</div>
      <div style={{ fontSize: 12, color: "#7b6b6b" }}>{sub}</div>
      {bar}
    </div>
  );
}
