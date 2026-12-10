// Price test (A/B) analysis — plain functions over the "prices shown" export (one row per visitor).
// Used by app/meta-ads/PriceTest.jsx; tested in app/lib/priceTest.test.mjs.
//
// Each visitor is put in a price group at random (A / B, ~60 / 40) and sees that group's scratch price; some are
// then offered a lower "gift" price, a few see the full price after a timer. The export says what each visitor was
// shown, whether they opened checkout, and whether / what they paid (Payment ID links to the sales export).
//
// What's a fair comparison:
//   • Group A vs group B — assignment is random, so the difference is caused by the prices. This is the answer.
//     Compared on conversion and on revenue per visitor (= conversion × price paid), with a significance test.
//   • Ad spend isn't tracked per visitor. Because the split is random, each group's visitors cost the same on average,
//     so a group's share of ad spend = its share of visitors. ROAS per group = its ad-attributed revenue ÷ that share.
//   • By price shown (₹249 / ₹199 gift / ₹375 / ₹299 gift) — NOT random inside a group: the gift goes to some
//     visitors and not others, so those visitors differ. Shown for the full picture, labelled as such.

import { parseCSV, ratio } from "./priceAnalysis.js";

const yes = (v) => /^(yes|true|1|y)$/i.test(String(v || "").trim());
const num = (v) => { const x = Number(v); return v !== "" && v != null && Number.isFinite(x) ? x : null; };
const REQUIRED = ["Price group", "First shown (IST)", "Lowest price shown INR", "Opened checkout", "Bought", "Amount paid INR"];

/** "Prices shown" export → { visitors, from, to }. Visitor IDs aren't kept. Throws a readable error on wrong files. */
export function readVisitors(text) {
  const rows = parseCSV(text);
  if (!rows.length) throw new Error("The file is empty.");
  const missing = REQUIRED.filter((k) => !(k in rows[0]));
  if (missing.length) throw new Error(`This doesn't look like the prices-shown export — missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`);
  const visitors = [];
  for (const r of rows) {
    const date = (r["First shown (IST)"] || "").slice(0, 10);
    const group = (r["Price group"] || "").trim().toUpperCase();
    if (!group || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const bought = yes(r.Bought);
    visitors.push({
      group, date, version: r["Price test version"] || "",
      scratch: num(r["Scratch price shown INR"]), gift: num(r["Gift price shown INR"]), giftAccepted: yes(r["Gift accepted"]),
      timer: num(r["Full price shown after timer INR"]), lowest: num(r["Lowest price shown INR"]),
      checkout: yes(r["Opened checkout"]) || bought, checkoutPrice: num(r["Checkout price INR"]),
      bought, paid: bought ? num(r["Amount paid INR"]) || 0 : 0, paymentId: bought ? r["Payment ID"] || "" : "",
    });
  }
  const dates = visitors.map((v) => v.date).sort();
  return { visitors, from: dates[0] || null, to: dates[dates.length - 1] || null };
}

// ── statistics ──
/** Standard normal CDF (Abramowitz–Stegun 7.1.26, |error| < 1.5e-7). */
export function normCdf(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}
const twoSidedP = (z) => (Number.isFinite(z) ? 2 * (1 - normCdf(Math.abs(z))) : null);

/** Two-proportion z-test: k1/n1 vs k2/n2 → { diff, low, high, p } (diff = p1 − p2, 95% interval). */
export function compareRates(k1, n1, k2, n2) {
  if (!(n1 > 0 && n2 > 0)) return null;
  const p1 = k1 / n1, p2 = k2 / n2, pool = (k1 + k2) / (n1 + n2);
  const sePool = Math.sqrt(pool * (1 - pool) * (1 / n1 + 1 / n2));
  const se = Math.sqrt(p1 * (1 - p1) / n1 + p2 * (1 - p2) / n2);
  return { diff: p1 - p2, low: p1 - p2 - 1.96 * se, high: p1 - p2 + 1.96 * se, p: sePool > 0 ? twoSidedP((p1 - p2) / sePool) : null };
}

/** Welch comparison of two means from { n, sum, sumSq } → { diff, low, high, p }. */
export function compareMeans(a, b) {
  if (!(a.n > 1 && b.n > 1)) return null;
  const m = (x) => x.sum / x.n;
  const v = (x) => Math.max(0, (x.sumSq - x.sum * x.sum / x.n) / (x.n - 1));
  const se = Math.sqrt(v(a) / a.n + v(b) / b.n);
  const diff = m(a) - m(b);
  return { diff, low: diff - 1.96 * se, high: diff + 1.96 * se, p: se > 0 ? twoSidedP(diff / se) : null };
}

/** Visitors needed per group to detect a revenue-per-visitor gap of `diff` (80% power, 5% two-sided). */
export function visitorsNeeded(a, b, diff) {
  if (!(a.n > 1 && b.n > 1) || !diff) return null;
  const v = (x) => Math.max(0, (x.sumSq - x.sum * x.sum / x.n) / (x.n - 1));
  return Math.ceil(((1.96 + 0.8416) ** 2) * (v(a) + v(b)) / (diff * diff));
}

// ── groups ──
const blank = () => ({ n: 0, checkout: 0, buyers: 0, revenue: 0, sum: 0, sumSq: 0, giftShown: 0, giftAccepted: 0, timerShown: 0, adBuyers: 0, adRevenue: 0 });
function addV(t, v, isAd) {
  t.n++; if (v.checkout) t.checkout++;
  if (v.bought) { t.buyers++; t.revenue += v.paid; if (isAd) { t.adBuyers++; t.adRevenue += v.paid; } }
  t.sum += v.paid; t.sumSq += v.paid * v.paid;
  if (v.gift != null) t.giftShown++;
  if (v.giftAccepted) t.giftAccepted++;
  if (v.timer != null) t.timerShown++;
  return t;
}
const withRates = (t) => ({
  ...t,
  checkoutRate: ratio(t.checkout, t.n), conv: ratio(t.buyers, t.n), checkoutToBuy: ratio(t.buyers, t.checkout),
  rpv: ratio(t.revenue, t.n), aov: ratio(t.revenue, t.buyers),
});

/**
 * Full test read-out.
 * opts.sales:   sales export rows (readSales().sales) — to tell ad buyers from the rest by Payment ID
 * opts.isAdSale(sale) → bool — sale came from a Meta ad (default: it has a campaign)
 * opts.adSpend: Meta spend over the same days (for ROAS per group); null = skip ROAS
 * opts.since / opts.until: limit to visitors first shown in these days
 */
export function priceTest(visitors, opts = {}) {
  const { sales = [], isAdSale = (s) => !!(s.last?.campaignId || s.last?.campaign), adSpend = null, since = null, until = null } = opts;
  const vs = visitors.filter((v) => (!since || v.date >= since) && (!until || v.date <= until));
  const saleById = new Map(sales.map((s) => [s.id, s]));
  const isAd = (v) => { const s = v.paymentId && saleById.get(v.paymentId); return !!s && isAdSale(s); };

  const byGroup = {};
  for (const v of vs) addV((byGroup[v.group] ||= blank()), v, isAd(v));
  const total = vs.reduce((t, v) => addV(t, v, isAd(v)), blank());
  const groups = Object.keys(byGroup).sort().map((g) => {
    const t = withRates(byGroup[g]);
    const share = ratio(t.n, total.n);
    const spend = adSpend == null || share == null ? null : adSpend * share;
    const prices = vs.filter((v) => v.group === g);
    const mode = (k) => { const c = {}; prices.forEach((v) => { if (v[k] != null) c[v[k]] = (c[v[k]] || 0) + 1; }); return Number(Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0]) || null; };
    return { group: g, ...t, share, spend, roas: ratio(t.adRevenue, spend), scratchPrice: mode("scratch"), giftPrice: mode("gift"), timerPrice: mode("timer") };
  });

  // A vs B (the two biggest groups)
  const [g1, g2] = [...groups].sort((a, b) => b.n - a.n).slice(0, 2).sort((a, b) => a.group.localeCompare(b.group));
  let compare = null;
  if (g1 && g2) {
    const conv = compareRates(g1.buyers, g1.n, g2.buyers, g2.n);
    const rpv = compareMeans(g1, g2);
    const winner = (rpv?.diff ?? 0) >= 0 ? g1 : g2;
    const loser = winner === g1 ? g2 : g1;
    compare = {
      a: g1.group, b: g2.group, conv, rpv,
      winner: winner.group, loser: loser.group,
      lift: ratio(winner.rpv - loser.rpv, loser.rpv),
      sure: rpv?.p != null && rpv.p < 0.05,
      needed: rpv ? visitorsNeeded(g1, g2, rpv.diff) : null,
    };
  }

  // by the lowest price each visitor saw (not random inside a group)
  const byLowest = {};
  for (const v of vs) if (v.lowest != null) addV((byLowest[`${v.group}|${v.lowest}`] ||= { ...blank(), group: v.group, price: v.lowest }), v, isAd(v));
  const lowest = Object.values(byLowest).map((t) => ({ ...withRates(t), gift: groups.find((g) => g.group === t.group)?.giftPrice === t.price }))
    .sort((a, b) => a.group.localeCompare(b.group) || b.price - a.price);

  // per day and per test version, per group
  const split = (keyOf) => {
    const out = {};
    for (const v of vs) addV(((out[keyOf(v)] ||= {})[v.group] ||= blank()), v, isAd(v));
    return Object.entries(out).sort(([a], [b]) => a.localeCompare(b)).map(([k, gs]) => ({ key: k, groups: Object.fromEntries(Object.entries(gs).map(([g, t]) => [g, withRates(t)])) }));
  };

  // data checks
  const paidMismatch = vs.filter((v) => v.bought && v.lowest != null && Math.round(v.paid) !== Math.round(v.lowest)).length;
  const buyersNotInSales = vs.filter((v) => v.bought && v.paymentId && !saleById.has(v.paymentId)).length;

  return {
    since: vs.map((v) => v.date).sort()[0] || null, until: vs.map((v) => v.date).sort().at(-1) || null,
    total: withRates(total), groups, compare, lowest,
    daily: split((v) => v.date), versions: split((v) => v.version || "(none)"),
    checks: { paidMismatch, buyersNotInSales, salesLinked: !!sales.length },
  };
}
