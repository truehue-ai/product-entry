"use client";

// The 15-day goal on /meta-ads: how the current fortnight is tracking against the P&L sheet's target (net sales,
// spend, ROAS). Reads only the cached snapshot plus the hand-entered actual revenue. Targets and the net-revenue
// maths live in app/lib/metaAdsRules.js.

import { useMemo } from "react";
import { C1, GOOD, BAD, istToday, fmtDay, Section } from "./shared";
import * as R from "../lib/metaAdsRules";

const istDayOf = (iso) => (iso ? new Date(Date.parse(iso) + 5.5 * 3600 * 1000).toISOString().slice(0, 10) : null);

// account totals per day from the snapshot: spend, pixel purchases (fb_pixel_purchase) and their value
function accountDaily(snap) {
  const account = {};
  for (const r of snap.daily) {
    const p = r.pxPurchases ?? r.purchases ?? 0;
    const v = r.pxRevenue !== undefined ? r.pxRevenue : r.revenue;
    const a = (account[r.date] ||= { date: r.date, spend: 0, purchases: 0, revenue: null });
    a.spend += r.spend || 0; a.purchases += p; if (v != null) a.revenue = (a.revenue ?? 0) + v;
  }
  return Object.values(account);
}

// actualDays: { date: { razorpay, app } } entered by hand on this page
export default function TodayActions({ snap, money, actualDays = {} }) {
  const today = istToday();
  const t = useMemo(() => {
    // entered Razorpay + App (net of GST and fees, like the sheet's targets) replace Meta's revenue on those days
    const actual = Object.fromEntries(Object.entries(actualDays).map(([d, e]) => [d, R.netRevenue(e)]));
    return R.computeTargets({ today, daily: accountDaily(snap), actual });
  }, [snap, today, actualDays]);
  const fetchedDay = istDayOf(snap.fetchedAt);
  const stale = fetchedDay && fetchedDay < today;

  return (
    <Section title={`15-day goal · ${t.period.label}`} sub="Net sales, spend and ROAS for this fortnight against the P&L sheet's target, counted up to yesterday.">
      {stale && (
        <div style={{ fontSize: 13, fontWeight: 600, color: "#92400e", background: "rgba(254,243,199,0.8)", borderRadius: 10, padding: "8px 12px" }}>
          Data is from {fmtDay(fetchedDay)}. Click ↻ Refresh now first.
        </div>
      )}
      <TargetsCard t={t} money={money} />
    </Section>
  );
}

function TargetsCard({ t, money }) {
  const p = t.period;
  const revPct = Math.min(100, (t.mtd.revenue / p.revenue) * 100);
  const pacePct = Math.min(100, (t.pace / p.revenue) * 100);
  const spendPct = Math.min(100, (t.mtd.spend / p.spend) * 100);
  const onTrack = t.status === "On track";
  const box = { background: "rgba(255,255,255,0.55)", borderRadius: 14, padding: "12px 14px", minWidth: 0, display: "flex", flexDirection: "column", gap: 3 };
  const lbl = { fontSize: 11, fontWeight: 700, color: "#7b6b6b", textTransform: "uppercase", letterSpacing: "0.05em" };
  const big = { fontSize: 22, fontWeight: 800, color: "#1a0a09", overflowWrap: "anywhere" };
  const small = { fontSize: 12, color: "#7b6b6b" };
  const of = (v) => <span style={{ fontSize: 13, color: "#7b6b6b", fontWeight: 600 }}> / {v}</span>;
  const Bar = ({ pct, color, marker }) => (
    <div style={{ position: "relative", height: 8, borderRadius: 4, background: "rgba(0,0,0,0.07)", margin: "3px 0" }}>
      <div style={{ width: `${pct}%`, height: "100%", borderRadius: 4, background: color }} />
      {marker != null && <div title={`Where you should be today: ${money(t.pace)}`} style={{ position: "absolute", left: `${marker}%`, top: -3, width: 2, height: 14, background: "#1a0a09" }} />}
    </div>
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="ma-grid-4">
        <div style={box}>
          <span style={lbl}>Net revenue · {p.label}</span>
          <span style={big}>{money(t.mtd.revenue)}{of(money(p.revenue))}</span>
          <Bar pct={revPct} color={t.mtd.revenue >= t.pace ? GOOD : BAD} marker={pacePct} />
          <span style={small}>{money(t.revenueNeeded)} to go · {t.mtd.purchases} sales so far</span>
          <span style={{ ...small, color: t.mtd.actualDays ? C1 : "#9b8b88" }}
            title={`Net, like the sheet's targets: GST taken out (÷ 1.${R.GST_PCT}), then Razorpay − ${R.RAZORPAY_FEE_PCT}% and App − ${R.APP_FEE_PCT}%. Meta's revenue is treated as Razorpay. Days with Razorpay + App entered use that instead of Meta's revenue, so purchases Meta attributes later aren't counted twice.`}>
            {t.mtd.actualDays ? `Actual revenue on ${t.mtd.actualDays} of ${t.daysDone} days, Meta on the rest · net of GST & fees` : "Meta revenue, net of GST & fees (no actual revenue entered yet)"}
          </span>
        </div>
        <div style={box}>
          <span style={lbl}>ROAS · {p.label}</span>
          <span style={{ ...big, color: t.plan.roas == null ? "#1a0a09" : t.plan.roas >= t.roasTarget ? GOOD : BAD }}>{t.plan.roas == null ? "—" : `${t.plan.roas.toFixed(2)}x`}{of(`${t.roasTarget.toFixed(2)}x`)}</span>
          <span style={small}>{money(t.plan.revenue)} from {money(t.plan.spend)} spent</span>
        </div>
        <div style={box}>
          <span style={lbl}>Spend · {p.label}</span>
          <span style={big}>{money(t.mtd.spend)}{of(money(p.spend))}</span>
          <Bar pct={spendPct} color={spendPct > 90 ? BAD : C1} />
          <span style={small}>{money(t.spendAllowedRest)} left to spend</span>
        </div>
        <div style={box}>
          <span style={lbl}>Target cost per sale</span>
          <span style={big}>{money(t.targetCPA)}</span>
          <span style={small} title={`${money(t.revPerPurchase)} revenue per sale ÷ ${t.roasTarget.toFixed(2)}${t.revPerPurchaseFallback ? " (fallback value)" : ""}`}>or lower</span>
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", background: "rgba(255,255,255,0.55)", borderRadius: 14, padding: "10px 14px" }}>
        <span style={{ fontSize: 13, fontWeight: 800, padding: "4px 12px", borderRadius: 999, color: "#fff", background: onTrack ? GOOD : BAD }}>
          {onTrack ? "✓ On track" : `Behind on ${t.behind.join(" & ")}`}
        </span>
        <span style={{ fontSize: 14, color: "#1a0a09" }}
          title={`15-day goal from the P&L sheet (net of GST & fees): sales ${money(p.revenue)}, spend up to ${money(p.spend)}, ROAS ${p.roas.toFixed(2)}x`}>
          Every day till {fmtDay(p.end)}: <b>{money(t.perDay.revenue)}</b> net revenue · <b>{t.perDay.purchases == null ? "—" : Math.ceil(t.perDay.purchases)}</b> sales · spend up to <b>{money(t.perDay.spend)}</b>
        </span>
      </div>
      {/* both 15-day goals of this month: what each half has done vs its goal */}
      <div className="ma-grid-2">
        {t.fortnights.map((f) => {
          const d = f.done;
          const pct = d ? Math.min(100, (d.revenue / f.revenue) * 100) : 0;
          const hit = d && d.revenue >= f.revenue;
          return (
            <div key={f.start} style={{ ...box, border: f.current ? `2px solid ${C1}` : "2px solid transparent" }}>
              <span style={lbl}>{f.label}{f.current ? " · now" : d ? " · done" : " · upcoming"}</span>
              <span style={{ fontSize: 16, fontWeight: 800, color: "#1a0a09" }}>{d ? money(d.revenue) : "—"}{of(money(f.revenue))}</span>
              <Bar pct={pct} color={hit ? GOOD : f.current ? C1 : d ? BAD : "rgba(0,0,0,0.15)"} />
              <span style={small}>
                Spend {d ? money(d.spend) : "—"} / {money(f.spend)} · ROAS {d?.roas == null ? "—" : `${d.roas.toFixed(2)}x`} / {f.roas.toFixed(2)}x
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
