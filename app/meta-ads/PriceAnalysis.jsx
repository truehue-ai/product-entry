"use client";

// Price analysis (Meta Ads page): which price gives the best ROAS, overall and per campaign / ad / day.
// Joins our per-sale export (CSV: amount, time, attributed campaign / ad) with Meta's per-ad, per-day spend from the
// page's snapshot. The CSV is read in the browser only — never uploaded or saved — and emails / guest IDs are
// dropped as it's read. How sales are matched and spend is shared out: app/lib/priceAnalysis.js.
// A second CSV (prices shown, one row per visitor in the A/B price test) adds conversion per price: PriceTest.jsx.

import { useCallback, useMemo, useRef, useState } from "react";
import {
  BarChart, Bar, Cell, ScatterChart, Scatter, ZAxis, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer, ReferenceLine, LabelList,
} from "recharts";
import { GL, C1, C2, GOOD, BAD, WARN, fmtDay, fmtInt, fmtRoas, Section, Segmented, TipBox, TipRow, Empty } from "./shared";
import { readSales, priceAnalysis, PRICE_RULES } from "../lib/priceAnalysis";
import { readVisitors } from "../lib/priceTest";
import PriceTest from "./PriceTest";

const axis = { tick: { fontSize: 11, fill: "#7b6b6b" }, tickLine: false, axisLine: false };
const pct = (r, d = 1) => (r == null || !isFinite(r) ? "—" : `${(r * 100).toFixed(d)}%`);
const MUTED = "#9b8b88";
const LEVELS = [["campaign", "Campaigns"], ["ad", "Ads"], ["day", "Days"]];
const LEVEL_NAME = { campaign: "campaign", ad: "ad", day: "day" };
const rs = (p) => `₹${fmtInt(p)}`;
const long = { day: "numeric", month: "short", year: "numeric" };

export default function PriceAnalysis({ snap, money, roasTarget }) {
  const [file, setFile] = useState(null); // { name, sales, skipped, from, to }
  const [vfile, setVfile] = useState(null); // prices shown: { name, visitors, from, to }
  const [touch, setTouch] = useState("last");
  const [level, setLevel] = useState("campaign");

  const readSalesFile = (text) => {
    const r = readSales(text);
    if (!r.sales.length) throw new Error("No captured sales in this file.");
    return r;
  };
  const readVisitorsFile = (text) => {
    const r = readVisitors(text);
    if (!r.visitors.length) throw new Error("No visitors in this file.");
    return r;
  };
  // a sale "from an ad" = it has a campaign under the chosen attribution
  const isAdSale = useCallback((x) => !!(x[touch]?.campaignId || x[touch]?.campaign), [touch]);
  const adSpendFor = useCallback((since, until) => snap.daily.reduce((t, r) => t + (r.date >= since && r.date <= until ? r.spend || 0 : 0), 0), [snap]);

  // the days both sources cover
  const span = useMemo(() => {
    if (!file) return null;
    const since = file.from > snap.compareSince ? file.from : snap.compareSince;
    const until = file.to < snap.until ? file.to : snap.until;
    return since <= until ? { since, until } : null;
  }, [file, snap]);

  const a = useMemo(() => (file && span
    ? priceAnalysis({ sales: file.sales, daily: snap.daily, ads: snap.ads, since: span.since, until: span.until, touch })
    : null), [file, span, snap, touch]);

  const tz = snap.account?.timezone;
  const tzWarn = tz && tz !== "Asia/Kolkata" && tz !== "Asia/Calcutta";

  const loaders = (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, background: "rgba(255,255,255,0.55)", borderRadius: 12, padding: "10px 14px" }}>
      <FileRow label="sales CSV" hint="The per-sale export (Payment ID, Time, Amount, Campaign, Ad set, Ad, Campaign ID…). Gives ROAS per price, campaign and ad."
        file={file} onLoad={setFile} read={readSalesFile}
        summary={(f) => <>{fmtInt(f.sales.length)} sales, {fmtDay(f.from)} – {fmtDay(f.to, long)}
          {f.skipped.notCaptured + f.skipped.badRow + f.skipped.duplicate > 0 && <span style={{ color: MUTED }}> · skipped {fmtInt(f.skipped.notCaptured)} not captured, {fmtInt(f.skipped.badRow)} unreadable, {fmtInt(f.skipped.duplicate)} duplicate</span>}</>} />
      <FileRow label="prices-shown CSV" hint="One row per visitor in the price test (group, prices shown, checkout, bought). Gives conversion per price and the A vs B result."
        file={vfile} onLoad={setVfile} read={readVisitorsFile}
        summary={(f) => <>{fmtInt(f.visitors.length)} visitors, {fmtDay(f.from)} – {fmtDay(f.to, long)}</>} />
      <span style={{ fontSize: 11.5, color: MUTED }}>
        Files are read in your browser only. Nothing is uploaded or saved; emails, guest IDs and visitor IDs are ignored. Reloading the page clears them.
      </span>
    </div>
  );
  const touchToggle = <Segmented value={touch} onChange={setTouch} options={[["last", "Last touch"], ["first", "First touch"]]} />;

  if (!file && !vfile) {
    return (
      <Section title="Price analysis" sub="Which price converts best and gives us the best ROAS. Load one or both exports.">
        {loaders}
      </Section>
    );
  }

  const test = vfile ? (
    <PriceTest vfile={vfile} sales={file?.sales || []} isAdSale={isAdSale} adSpendFor={adSpendFor} money={money} roasTarget={roasTarget} />
  ) : null;

  if (!file || !span || !a) {
    return (
      <Section title="Price analysis" sub="Which price converts best and gives us the best ROAS." right={file ? touchToggle : null}>
        {loaders}
        {test}
        {file && <Empty>The sales in this file ({fmtDay(file.from)} – {fmtDay(file.to, long)}) don&apos;t overlap the Meta data on this page ({fmtDay(snap.compareSince)} – {fmtDay(snap.until, long)}). Refresh Meta Ads, or load a newer export.</Empty>}
      </Section>
    );
  }

  const chartData = a.byPrice.map((p) => ({ ...p, label: rs(p.price) }));
  const entities = level === "campaign" ? a.campaigns : level === "ad" ? a.ads : a.days;
  const c = a.counts;

  return (
    <Section title="Price analysis"
      sub="Which price converts best and gives us the best ROAS: the randomised price test first, then every sale tied to the ad that got it and that ad's Meta spend."
      right={touchToggle}>
      {loaders}
      {test}

      <div style={{ borderTop: "1px solid rgba(171,31,16,0.12)", paddingTop: 12 }}>
        <div style={{ fontSize: 15, fontWeight: 800, color: "#7b241c" }}>ROAS by price, campaign and ad</div>
        <div style={{ fontSize: 11.5, color: MUTED }}>
          {fmtDay(a.since)} – {fmtDay(a.until, long)}: the days covered by both the sales file and Meta. Every sale carries its ad&apos;s Meta spend, so each price gets its own ROAS.
        </div>
      </div>

      {/* How it works */}
      <div style={{ fontSize: 12, color: "#7b6b6b", lineHeight: 1.55, background: "rgba(255,255,255,0.55)", borderRadius: 12, padding: "10px 14px" }}>
        <b style={{ color: "#1a0a09" }}>How sales are connected to spend.</b> Each sale is matched to its Meta ad (by ad ID, or by ad name inside its
        campaign), or to its campaign when the ad can&apos;t be identified. A sale carries an equal share of its ad&apos;s spend on the day of the sale, plus
        a share of that ad&apos;s spend on days it sold nothing. In each campaign, spend on ads with no matched sale goes to that campaign&apos;s sales
        whose ad wasn&apos;t identified, or else counts as &ldquo;ads with no sale&rdquo;. Every rupee of Meta spend is counted once.{" "}
        <b style={{ color: "#1a0a09" }}>ROAS at a price</b> = revenue of sales at that price ÷ the ad spend they carry. Sales not from ads (e.g. link in
        bio) are left out of ROAS. {touch === "last" ? "Last touch" : "First touch"} attribution is used{a.touchDiffers ? ` (${fmtInt(a.touchDiffers)} sales differ between the two)` : ""}.
        &ldquo;Best&rdquo; needs {PRICE_RULES.minPurchases}+ sales. These are sales only, so they show what each price earns once someone buys;
        {vfile ? " how often each price converts is in the price test above." : " load the prices-shown CSV for conversion per price."}
        A campaign&apos;s price mix comes from the test&apos;s random split, but different campaigns bring different people, so read campaign rows as campaign quality, and the test above for price.
        {tzWarn && <b style={{ color: WARN }}> Note: the ad account&apos;s days are in {tz}, the sales in India time, so sales near midnight may land on a neighbouring day.</b>}
      </div>

      {/* Headline */}
      <div className="ma-grid-4">
        <Headline label="Best price · ROAS" pick={a.best} money={money} value={(b) => `ROAS ${fmtRoas(b.roas)}`} />
        <Headline label="Lowest ad cost per sale" pick={a.cheapest} money={money} value={(b) => `${money(b.cpp)} of ad spend per sale`} />
        <Headline label="Most bought price" pick={a.mostBought} money={money} min={1} value={(b) => `${pct(b.share, 0)} of ad sales`} />
        <div style={{ ...GL.card, padding: "14px 16px", minWidth: 0 }}>
          <div style={labelSt}>Ads overall</div>
          <div style={{ fontSize: 26, fontWeight: 800, color: "#1a0a09", margin: "4px 0 2px" }}>ROAS {fmtRoas(a.all.roas)}</div>
          <div style={{ fontSize: 12, color: "#374151" }}>{fmtInt(c.paid)} ad sales · {money(a.all.revenue)} · {money(a.all.spend)} spent</div>
          <div style={{ fontSize: 11.5, color: MUTED, marginTop: 4, lineHeight: 1.4 }}>
            Meta reported {fmtInt(a.metaReported.purchases)} purchases ({money(a.metaReported.revenue)}) for the same days.
            {c.organic > 0 && ` ${fmtInt(c.organic)} more sales (${money(a.organic.revenue)}) weren't from ads.`}
          </div>
        </div>
      </div>

      {/* Matching quality */}
      <div style={{ fontSize: 12.5, color: "#374151", display: "flex", gap: 14, flexWrap: "wrap" }}>
        <span>✓ <b>{fmtInt(c.adLevel)}</b> sales matched to their exact ad</span>
        {c.campaignLevel > 0 && <span>· <b>{fmtInt(c.campaignLevel)}</b> to their campaign only</span>}
        {c.noSpend > 0 && <span style={{ color: WARN }}>· <b>{fmtInt(c.noSpend)}</b> to a campaign with no Meta spend in these days (they carry ₹0)</span>}
        {a.noSale.ads > 0 && <span>· <b>{fmtInt(a.noSale.ads)}</b> ads spent {money(a.noSale.spend)} with no sale</span>}
      </div>

      {!a.byPrice.length ? <Empty>No sales from ads in these days.</Empty> : (
        <>
          {/* Charts by price */}
          <div className="ma-grid-3">
            <Mini title="ROAS by price" sub={`Lighter = under ${PRICE_RULES.minPurchases} sales. Dashed = target ${roasTarget}.`}>
              <PriceBars data={chartData} dataKey="roas" color={C2} fmt={(v) => (v == null ? "" : v.toFixed(2))} money={money} target={roasTarget} />
            </Mini>
            <Mini title="Ad cost per sale by price" sub="Ad spend carried by each sale, on average">
              <PriceBars data={chartData} dataKey="cpp" color={C1} fmt={(v) => (v == null ? "" : money(v))} money={money} />
            </Mini>
            <Mini title="Sales by price" sub="Sales from ads at each price">
              <PriceBars data={chartData} dataKey="purchases" color={C1} fmt={(v) => (v == null ? "" : fmtInt(v))} money={money} />
            </Mini>
          </div>

          {/* Price table */}
          <div className="m-scroll-x" style={{ overflow: "auto", borderRadius: 12, border: "1px solid rgba(171,31,16,0.08)", background: "rgba(255,255,255,0.6)" }}>
            <table className="ma">
              <thead>
                <tr><th className="l name">Price</th><th>Sales</th><th>Revenue</th><th>Ad spend carried</th><th>ROAS</th><th>Ad cost / sale</th><th>Revenue − ad spend</th><th>Not from ads</th></tr>
              </thead>
              <tbody>
                {a.byPrice.map((p) => (
                  <tr key={p.price} style={{ opacity: p.enough ? 1 : 0.7 }}>
                    <td className="l name">
                      <b>{rs(p.price)}</b>
                      {a.best?.price === p.price && <span style={pill}>best ROAS</span>}
                      {!p.enough && <div style={{ fontSize: 11, color: WARN }}>low data</div>}
                    </td>
                    <td>{fmtInt(p.purchases)} <span style={{ color: MUTED, fontSize: 11 }}>({pct(p.share, 0)})</span></td>
                    <td>{money(p.revenue)}</td>
                    <td>{money(p.spend)}</td>
                    <td><b style={{ color: p.roas != null && p.roas >= roasTarget ? GOOD : "#1a0a09" }}>{fmtRoas(p.roas)}</b></td>
                    <td>{money(p.cpp)}</td>
                    <td>{money(p.revenue - p.spend)}</td>
                    <td style={{ color: MUTED }}>{fmtInt(a.organic.byPrice[p.price] || 0)}</td>
                  </tr>
                ))}
                {a.noSale.spend > 0 && (
                  <tr style={{ color: "#7b6b6b" }}>
                    <td className="l name"><i>Ads with no sale</i><div style={{ fontSize: 11 }}>{fmtInt(a.noSale.ads)} ads</div></td>
                    <td>0</td><td>—</td><td>{money(a.noSale.spend)}</td><td>—</td><td>—</td><td>{money(-a.noSale.spend)}</td><td />
                  </tr>
                )}
                <tr style={{ fontWeight: 700 }}>
                  <td className="l name">Total from ads</td>
                  <td>{fmtInt(a.all.purchases)}</td><td>{money(a.all.revenue)}</td><td>{money(a.all.spend)}</td>
                  <td>{fmtRoas(a.all.roas)}</td><td>{money(a.all.cpp)}</td><td>{money(a.all.revenue - a.all.spend)}</td>
                  <td style={{ color: MUTED }}>{fmtInt(c.organic)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Each ad: average price vs ROAS */}
      <Mini title="Each ad: average price vs ROAS" sub={`One dot per ad with sales. ROAS uses all its spend. Bigger dot = more spend. Dashed = target ${roasTarget}.`}>
        {a.scatter.length ? (
          <ResponsiveContainer width="100%" height={280}>
            <ScatterChart margin={{ top: 10, right: 16, left: 0, bottom: 6 }}>
              <CartesianGrid stroke="rgba(0,0,0,0.05)" />
              <XAxis type="number" dataKey="aov" name="Average price" {...axis} tickFormatter={(v) => rs(v)} domain={["dataMin - 20", "dataMax + 20"]} />
              <YAxis type="number" dataKey="roas" name="ROAS" {...axis} width={40} tickFormatter={(v) => v.toFixed(1)} />
              <ZAxis type="number" dataKey="spend" range={[60, 600]} />
              <ReferenceLine y={roasTarget} stroke={GOOD} strokeDasharray="5 4" />
              <Tooltip cursor={{ strokeDasharray: "3 3" }} content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload;
                return (
                  <TipBox title={d.name}>
                    <TipRow label="Average price" value={money(d.aov)} />
                    <TipRow label="ROAS" value={fmtRoas(d.roas)} />
                    <TipRow label="Sales" value={fmtInt(d.purchases)} />
                    <TipRow label="Spend" value={money(d.spend)} />
                  </TipBox>
                );
              }} />
              <Scatter data={a.scatter} fill={C1} fillOpacity={0.7} stroke="#fff" strokeWidth={1.5} />
            </ScatterChart>
          </ResponsiveContainer>
        ) : <Empty>No identified ad had a sale in these days.</Empty>}
      </Mini>

      {/* Campaign / ad / day × price */}
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: "#1a0a09" }}>ROAS at each price, by {LEVEL_NAME[level]}</div>
          <div style={{ fontSize: 11.5, color: MUTED }}>
            Each cell: ROAS of the sales at that price (with the ad spend they carry) and how many sold. Green = that {LEVEL_NAME[level]}&apos;s best
            price ({PRICE_RULES.minEntityPurchases}+ sales). &ldquo;ROAS&rdquo; = all its sales ÷ all its spend. &ldquo;Meta said&rdquo; = purchases Meta reported, to compare.
          </div>
        </div>
        <Segmented value={level} onChange={setLevel} options={LEVELS} />
      </div>
      <div className="m-scroll-x" style={{ overflow: "auto", maxHeight: 560, borderRadius: 12, border: "1px solid rgba(171,31,16,0.08)", background: "rgba(255,255,255,0.6)" }}>
        <table className="ma">
          <thead>
            <tr>
              <th className="l name">{{ campaign: "Campaign", ad: "Ad", day: "Day" }[level]}</th>
              <th>Spend</th><th>Sales</th><th>Meta said</th><th>Avg price</th><th>ROAS</th>
              {a.byPrice.map((p) => <th key={p.price}>{rs(p.price)}</th>)}
              <th>Best price</th>
            </tr>
          </thead>
          <tbody>
            {entities.map((e) => (
              <tr key={e.id}>
                <td className="l name">
                  <div style={{ fontWeight: 600 }}>{level === "day" ? fmtDay(e.name, { weekday: "short", day: "numeric", month: "short" }) : e.name}</div>
                  {e.sub && <div style={{ fontSize: 11, color: MUTED }}>{e.sub}</div>}
                </td>
                <td>{money(e.spend)}</td>
                <td>{fmtInt(e.purchases)}</td>
                <td style={{ color: MUTED }}>{fmtInt(e.metaPurchases)}</td>
                <td>{money(e.aov)}</td>
                <td><b>{fmtRoas(e.roas)}</b></td>
                {a.byPrice.map((p) => {
                  const cell = e.cells[p.price];
                  const isBest = e.best?.price === p.price;
                  return (
                    <td key={p.price} style={isBest ? { background: "rgba(22,163,74,0.12)" } : undefined}>
                      {cell ? (
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
                          <span style={{ fontWeight: isBest ? 800 : 600, color: isBest ? GOOD : "#1a0a09" }}>{fmtRoas(cell.roas)}</span>
                          <span style={{ fontSize: 11, color: MUTED }}>{fmtInt(cell.purchases)} sold</span>
                        </div>
                      ) : <span style={{ color: "#c0b0b0" }}>—</span>}
                    </td>
                  );
                })}
                <td>{e.best ? <b style={{ color: GOOD }}>{rs(e.best.price)}</b> : <span style={{ fontSize: 11, color: MUTED }}>{e.purchases ? "not enough data" : "no sales"}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

// One "load a CSV" row: button, what's loaded, Remove, and a readable error.
function FileRow({ label, hint, file, onLoad, read, summary }) {
  const input = useRef(null);
  const [error, setError] = useState("");
  const onPick = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = ""; // picking the same file again still reloads it
    if (!f) return;
    setError("");
    try { onLoad({ name: f.name, ...read(await f.text()) }); } catch (err) { setError(err?.message || "Couldn't read that file."); }
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <input ref={input} type="file" accept=".csv,text/csv" onChange={onPick} style={{ display: "none" }} />
      <button className="th-btn-outline" style={{ ...GL.btnOutline, minWidth: 200 }} onClick={() => input.current?.click()}>
        {file ? `Load a different ${label}` : `⬆ Load ${label}`}
      </button>
      <span style={{ fontSize: 12.5, color: "#374151", flex: "1 1 280px" }}>
        {file ? <><b>{file.name}</b> · {summary(file)}</> : <span style={{ color: MUTED }}>{hint}</span>}
      </span>
      {file && <button onClick={() => onLoad(null)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 12, fontWeight: 600, color: MUTED, textDecoration: "underline" }}>Remove</button>}
      {error && <span style={{ flexBasis: "100%", fontSize: 12.5, color: BAD, fontWeight: 600 }}>{error}</span>}
    </div>
  );
}

const labelSt = { fontSize: 11, fontWeight: 700, color: "#7b6b6b", textTransform: "uppercase", letterSpacing: "0.05em" };
const pill = { marginLeft: 6, fontSize: 10.5, fontWeight: 700, color: GOOD, background: "rgba(22,163,74,0.1)", borderRadius: 6, padding: "1px 6px" };

function Headline({ label, pick, value, money, min = PRICE_RULES.minPurchases }) {
  return (
    <div style={{ ...GL.card, padding: "14px 16px", minWidth: 0 }}>
      <div style={labelSt}>{label}</div>
      {pick ? (
        <>
          <div style={{ fontSize: 26, fontWeight: 800, color: "#1a0a09", margin: "4px 0 2px" }}>{rs(pick.price)}</div>
          <div style={{ fontSize: 12.5, color: "#374151", fontWeight: 600 }}>{value(pick)}</div>
          <div style={{ fontSize: 11.5, color: MUTED, marginTop: 3 }}>{fmtInt(pick.purchases)} sales · {money(pick.revenue)} revenue · {money(pick.spend)} ad spend</div>
        </>
      ) : (
        <>
          <div style={{ fontSize: 22, fontWeight: 800, color: MUTED, margin: "4px 0 2px" }}>Not enough data</div>
          <div style={{ fontSize: 11.5, color: MUTED }}>No price has {min}+ sales yet</div>
        </>
      )}
    </div>
  );
}

function Mini({ title, sub, children }) {
  return (
    <div style={{ background: "rgba(255,255,255,0.55)", borderRadius: 14, padding: "12px 12px 8px", display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
      <div>
        <div style={{ fontSize: 13, fontWeight: 700, color: "#1a0a09" }}>{title}</div>
        {sub && <div style={{ fontSize: 11.5, color: MUTED }}>{sub}</div>}
      </div>
      {children}
    </div>
  );
}

function PriceBars({ data, dataKey, color, fmt, money, target }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ top: 18, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="rgba(0,0,0,0.05)" vertical={false} />
        <XAxis dataKey="label" {...axis} />
        <YAxis {...axis} width={50} tickFormatter={fmt} />
        {target != null && <ReferenceLine y={target} stroke={GOOD} strokeDasharray="5 4" />}
        <Tooltip cursor={{ fill: "rgba(171,31,16,0.05)" }} content={({ active, payload }) => {
          if (!active || !payload?.length) return null;
          const p = payload[0].payload;
          return (
            <TipBox title={`${rs(p.price)}${p.enough ? "" : " · low data"}`}>
              <TipRow color={C2} label="ROAS" value={fmtRoas(p.roas)} />
              <TipRow label="Sales" value={`${fmtInt(p.purchases)} (${pct(p.share, 0)})`} />
              <TipRow label="Revenue" value={money(p.revenue)} />
              <TipRow label="Ad spend carried" value={money(p.spend)} />
              <TipRow label="Ad cost / sale" value={money(p.cpp)} />
            </TipBox>
          );
        }} />
        <Bar dataKey={dataKey} fill={color} radius={[4, 4, 0, 0]} maxBarSize={40}>
          {data.map((p) => <Cell key={p.price} fillOpacity={p.enough ? 1 : 0.4} />)}
          <LabelList dataKey={dataKey} position="top" formatter={fmt} style={{ fontSize: 11, fill: "#374151", fontWeight: 600 }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
