"use client";

// Price test (A/B) block of the Price analysis section: the randomised A vs B comparison (the fair answer),
// conversion by the price each visitor saw, gift offer, daily trend and data checks.
// Calculations: app/lib/priceTest.js.

import { useMemo } from "react";
import { LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from "recharts";
import { GL, C1, C2, GOOD, BAD, WARN, fmtDay, fmtInt, fmtRoas, TipBox, TipRow, Empty } from "./shared";
import { priceTest } from "../lib/priceTest";

const pct = (r, d = 1) => (r == null || !isFinite(r) ? "—" : `${(r * 100).toFixed(d)}%`);
const pp = (r, d = 1) => (r == null || !isFinite(r) ? "—" : `${r > 0 ? "+" : r < 0 ? "−" : "±"}${Math.abs(r * 100).toFixed(d)} pts`);
const rs = (p) => (p == null ? "—" : `₹${fmtInt(p)}`);
const MUTED = "#9b8b88";
const GROUP_COLOR = (g, i) => (i === 0 ? C1 : C2);
const labelSt = { fontSize: 11, fontWeight: 700, color: "#7b6b6b", textTransform: "uppercase", letterSpacing: "0.05em" };
const sub = { fontSize: 11.5, color: MUTED, lineHeight: 1.45 };
const box = { background: "rgba(255,255,255,0.55)", borderRadius: 14, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 10, minWidth: 0 };
const tableWrap = { overflow: "auto", borderRadius: 12, border: "1px solid rgba(171,31,16,0.08)", background: "rgba(255,255,255,0.6)" };

/** vfile: readVisitors() result · sales: readSales().sales or [] · isAdSale(sale) · adSpendFor(since, until) → ₹ */
export default function PriceTest({ vfile, sales, isAdSale, adSpendFor, money, roasTarget }) {
  const t = useMemo(() => {
    const first = priceTest(vfile.visitors, { sales, isAdSale });
    const spend = sales.length && first.since ? adSpendFor(first.since, first.until) : null;
    return spend == null ? first : priceTest(vfile.visitors, { sales, isAdSale, adSpend: spend });
  }, [vfile, sales, isAdSale, adSpendFor]);

  if (!t.total.n) return <Empty>No visitors in the prices-shown file.</Empty>;
  const gs = t.groups.filter((g) => g.group === t.compare?.a || g.group === t.compare?.b);
  const others = t.groups.filter((g) => !gs.includes(g));
  const c = t.compare;
  const win = gs.find((g) => g.group === c?.winner);
  const lose = gs.find((g) => g.group === c?.loser);
  const priceLabel = (g) => `${rs(g.scratchPrice)}${g.giftPrice ? ` · gift ${rs(g.giftPrice)}` : ""}`;
  const showRoas = gs.some((g) => g.roas != null);

  const daily = t.daily.map((d) => ({ day: d.key, ...Object.fromEntries(gs.map((g) => [g.group, d.groups[g.group]?.conv ?? null])),
    ...Object.fromEntries(gs.map((g) => [`${g.group}_n`, d.groups[g.group]?.n || 0])) }));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div>
        <div style={{ fontSize: 15, fontWeight: 800, color: "#7b241c" }}>The price test (A / B)</div>
        <div style={sub}>
          {fmtInt(t.total.n)} visitors, {fmtDay(t.since)} – {fmtDay(t.until, { day: "numeric", month: "short", year: "numeric" })}. Each visitor was put in a price
          group at random, so <b>A vs B is a fair test of price</b>: same kind of people, same ads, only the price differs. Revenue per visitor
          (conversion × price paid) decides the winner, because it&apos;s what ROAS follows when every visitor costs the same.
        </div>
      </div>

      {/* Verdict */}
      {c && win && lose && (
        <div style={{ ...GL.card, padding: "14px 18px", borderLeft: `4px solid ${c.sure ? GOOD : WARN}` }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: "#1a0a09" }}>
            {c.sure ? "✓ " : "⏳ "}Group {win.group} ({priceLabel(win)}) earns {pct(c.lift, 0)} more per visitor than group {lose.group} ({priceLabel(lose)})
          </div>
          <div style={{ fontSize: 12.5, color: "#374151", marginTop: 4, lineHeight: 1.5 }}>
            {(() => {
              // c.rpv is a − b; turn it into winner − loser
              const flip = c.winner !== c.a;
              const lo = flip ? -c.rpv.high : c.rpv.low, hi = flip ? -c.rpv.low : c.rpv.high;
              return <>{money(win.rpv, 2)} vs {money(lose.rpv, 2)} per visitor (difference {money(Math.abs(c.rpv.diff), 2)}, 95% range {money(lo, 2)} to {money(hi, 2)}{lo < 0 ? ", which includes zero" : ""}).</>;
            })()}
            {" "}Conversion {pct(gs[0].conv)} vs {pct(gs[1].conv)} ({c.a} − {c.b}: {pp(c.conv?.diff)}, p = {c.conv?.p == null ? "—" : c.conv.p.toFixed(3)}).
          </div>
          <div style={{ fontSize: 12.5, marginTop: 6, fontWeight: 600, color: c.sure ? GOOD : WARN }}>
            {c.sure
              ? `Statistically clear (p = ${c.rpv.p.toFixed(3)}): this gap is very unlikely to be chance.`
              : `Not clear yet (p = ${c.rpv?.p == null ? "—" : c.rpv.p.toFixed(2)}): the gap could still be chance.${c.needed ? ` To be sure of a gap this size, you'd need about ${fmtInt(c.needed)} visitors per group (you have ${fmtInt(Math.min(gs[0].n, gs[1].n))}).` : ""}`}
          </div>
        </div>
      )}

      {/* Group cards */}
      <div className="ma-grid-2">
        {gs.map((g, i) => (
          <div key={g.group} style={{ ...GL.card, padding: "14px 16px", minWidth: 0, borderTop: `3px solid ${GROUP_COLOR(g.group, i)}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
              <div style={labelSt}>Group {g.group} · {pct(g.share, 0)} of visitors</div>
              {c?.winner === g.group && <span style={{ fontSize: 11, fontWeight: 700, color: c.sure ? GOOD : WARN }}>{c.sure ? "winner" : "ahead"}</span>}
            </div>
            <div style={{ fontSize: 20, fontWeight: 800, color: "#1a0a09", margin: "4px 0 8px" }}>{priceLabel(g)}{g.timerPrice ? <span style={{ fontSize: 12, color: MUTED, fontWeight: 600 }}> · {rs(g.timerPrice)} after timer</span> : null}</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 10 }}>
              <Stat label="Revenue / visitor" value={money(g.rpv, 2)} strong />
              <Stat label="Conversion" value={pct(g.conv, 2)} note={`${fmtInt(g.buyers)} of ${fmtInt(g.n)}`} />
              <Stat label="Opened checkout" value={pct(g.checkoutRate)} note={`${pct(g.checkoutToBuy, 0)} of them bought`} />
              <Stat label="Avg paid" value={money(g.aov)} note={`${money(g.revenue)} total`} />
              {showRoas && <Stat label="ROAS (ads)" value={fmtRoas(g.roas)} note={`${money(g.adRevenue)} from ${fmtInt(g.adBuyers)} ad buyers ÷ ${money(g.spend)}`}
                color={g.roas == null ? undefined : g.roas >= roasTarget ? GOOD : BAD} />}
              <Stat label="Gift offered" value={pct(ratio(g.giftShown, g.n), 0)} note={`${fmtInt(g.giftAccepted)} accepted`} />
            </div>
          </div>
        ))}
      </div>
      {showRoas ? (
        <div style={sub}>
          ROAS per group: ad spend for {fmtDay(t.since)} – {fmtDay(t.until)} shared by each group&apos;s share of visitors (fair, because visitors were assigned at
          random), against revenue from that group&apos;s buyers who came from an ad (matched to the sales file by Payment ID).
        </div>
      ) : <div style={sub}>Load the sales CSV too to see ROAS per group.</div>}
      {others.length > 0 && <div style={sub}>Also in the file: {others.map((g) => `group ${g.group} (${fmtInt(g.n)} visitors, ${fmtInt(g.buyers)} bought)`).join(", ")} — too small to compare, left out above.</div>}

      {/* Funnel */}
      <div style={box}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: "#1a0a09" }}>Funnel by group</div>
          <div style={sub}>Where each price loses people. % = share of that group&apos;s visitors.</div>
        </div>
        <div className="m-scroll-x" style={tableWrap}>
          <table className="ma">
            <thead><tr><th className="l name">Step</th>{gs.map((g) => <th key={g.group}>Group {g.group}</th>)}</tr></thead>
            <tbody>
              {[["Saw the price", (g) => g.n], ["Offered the gift price", (g) => g.giftShown], ["Accepted the gift", (g) => g.giftAccepted],
                ["Opened checkout", (g) => g.checkout], ["Bought", (g) => g.buyers]].map(([label, f]) => (
                <tr key={label}>
                  <td className="l name">{label}</td>
                  {gs.map((g) => <td key={g.group}>{fmtInt(f(g))} <span style={{ color: MUTED, fontSize: 11 }}>({pct(ratio(f(g), g.n))})</span></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* By the price each visitor saw */}
      <div style={box}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: "#1a0a09" }}>Conversion by the lowest price each visitor saw</div>
          <div style={sub}>
            <b style={{ color: WARN }}>Not a random split:</b> inside a group, only some visitors are offered the gift price, so the people at the gift price
            are a different kind of visitor (probably ones about to leave). Use this to see how each price performs, and the A vs B result above to decide.
          </div>
        </div>
        <div className="m-scroll-x" style={tableWrap}>
          <table className="ma">
            <thead><tr><th className="l name">Lowest price seen</th><th>Visitors</th><th>Opened checkout</th><th>Bought</th><th>Conversion</th><th>Checkout → buy</th><th>Revenue / visitor</th></tr></thead>
            <tbody>
              {t.lowest.map((x) => {
                const best = t.lowest.filter((y) => y.n >= 30).sort((a, b) => (b.conv ?? 0) - (a.conv ?? 0))[0];
                return (
                  <tr key={`${x.group}|${x.price}`} style={{ opacity: x.n >= 30 ? 1 : 0.65 }}>
                    <td className="l name">
                      <b>{rs(x.price)}</b> <span style={{ color: MUTED, fontSize: 11.5 }}>group {x.group}{x.gift ? " · gift" : ""}</span>
                      {best === x && <span style={{ marginLeft: 6, fontSize: 10.5, fontWeight: 700, color: GOOD, background: "rgba(22,163,74,0.1)", borderRadius: 6, padding: "1px 6px" }}>best conversion</span>}
                      {x.n < 30 && <div style={{ fontSize: 11, color: WARN }}>under 30 visitors</div>}
                    </td>
                    <td>{fmtInt(x.n)}</td>
                    <td>{fmtInt(x.checkout)} <span style={{ color: MUTED, fontSize: 11 }}>({pct(x.checkoutRate)})</span></td>
                    <td>{fmtInt(x.buyers)}</td>
                    <td><b>{pct(x.conv, 2)}</b></td>
                    <td>{pct(x.checkoutToBuy, 0)}</td>
                    <td>{money(x.rpv, 2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Daily */}
      <div style={box}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: "#1a0a09" }}>Conversion per day</div>
          <div style={sub}>Is the gap steady, or one lucky day? Days with few visitors jump around.</div>
        </div>
        <div style={{ display: "flex", gap: 16, fontSize: 12, color: "#374151" }}>
          {gs.map((g, i) => <span key={g.group} style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 12, height: 3, borderRadius: 2, background: GROUP_COLOR(g.group, i) }} />Group {g.group} ({priceLabel(g)})</span>)}
        </div>
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={daily} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
            <XAxis dataKey="day" tickFormatter={(d) => fmtDay(d)} tick={{ fontSize: 11, fill: "#7b6b6b" }} tickLine={false} axisLine={false} minTickGap={16} />
            <YAxis tick={{ fontSize: 11, fill: "#7b6b6b" }} tickLine={false} axisLine={false} width={44} tickFormatter={(v) => `${Math.round(v * 100)}%`} />
            <Tooltip content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const r = payload[0].payload;
              return (
                <TipBox title={fmtDay(label, { weekday: "short", day: "numeric", month: "short" })}>
                  {gs.map((g, i) => <TipRow key={g.group} color={GROUP_COLOR(g.group, i)} label={`Group ${g.group}`} value={`${pct(r[g.group])} of ${fmtInt(r[`${g.group}_n`])}`} />)}
                </TipBox>
              );
            }} />
            {gs.map((g, i) => <Line key={g.group} type="monotone" dataKey={g.group} stroke={GROUP_COLOR(g.group, i)} strokeWidth={2} connectNulls dot={{ r: 3, fill: GROUP_COLOR(g.group, i) }} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* Test versions */}
      {t.versions.length > 1 && (
        <div style={box}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#1a0a09" }}>By test version</div>
            <div style={sub}>The test changed over time (e.g. the price after the timer). If versions disagree, trust the bigger one.</div>
          </div>
          <div className="m-scroll-x" style={tableWrap}>
            <table className="ma">
              <thead><tr><th className="l name">Version</th>{gs.map((g) => <th key={g.group}>Group {g.group}: conversion · revenue / visitor</th>)}</tr></thead>
              <tbody>
                {t.versions.map((v) => (
                  <tr key={v.key}>
                    <td className="l name">{v.key}</td>
                    {gs.map((g) => {
                      const x = v.groups[g.group];
                      return <td key={g.group}>{x ? <>{pct(x.conv)} · {money(x.rpv, 2)} <span style={{ color: MUTED, fontSize: 11 }}>({fmtInt(x.n)} visitors)</span></> : "—"}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Data checks */}
      <div style={sub}>
        <b>Data checks:</b>{" "}
        {t.checks.paidMismatch ? `${fmtInt(t.checks.paidMismatch)} buyers paid a different amount from the lowest price they saw (e.g. didn't use the gift). ` : ""}
        {t.checks.salesLinked && t.checks.buyersNotInSales ? `${fmtInt(t.checks.buyersNotInSales)} buyers aren't in the sales file, so they count as not from ads. ` : ""}
        Conversion per campaign isn&apos;t possible: the file only knows the campaign of people who bought.
      </div>
    </div>
  );
}

const ratio = (a, b) => (a == null || !(b > 0) ? null : a / b);

function Stat({ label, value, note, strong, color }) {
  return (
    <div>
      <div style={{ fontSize: 10.5, fontWeight: 700, color: "#7b6b6b", textTransform: "uppercase", letterSpacing: "0.04em" }}>{label}</div>
      <div style={{ fontSize: strong ? 20 : 16, fontWeight: 800, color: color || "#1a0a09" }}>{value}</div>
      {note && <div style={{ fontSize: 11, color: MUTED }}>{note}</div>}
    </div>
  );
}
