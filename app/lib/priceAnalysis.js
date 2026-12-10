// Price analysis for Meta Ads — which price gives the best ROAS, overall and per campaign / ad / day.
// Used by app/meta-ads/PriceAnalysis.jsx; tested in app/lib/priceAnalysis.test.mjs.
//
// Two sources, joined here:
//   • Our sales export (CSV, one row per payment): exact amount paid, time (IST), and the campaign / ad set / ad the
//     sale was attributed to (last touch, plus first touch). Loaded in the browser; emails / guest IDs are dropped on read.
//   • Meta's per-ad, per-day spend from the page's snapshot (snap.daily, snap.ads).
// Each sale is matched to its Meta ad (by ad ID, or by ad name inside its campaign) or, failing that, to its campaign.
// Spend is then handed to sales so every rupee is counted exactly once:
//   - an ad that has sales: each sale gets an equal share of that ad's spend on the day of the sale, plus an equal
//     share of the ad's spend on days in the period when it sold nothing;
//   - in each campaign, spend of ads with no matched sale goes the same way to that campaign's sales whose ad
//     couldn't be identified; if there are none, it's "spend with no sale";
// ROAS at a price = revenue of sales at that price ÷ the ad spend those sales carry.
// What this can't know: how many people were SHOWN each price and didn't buy — there's no conversion rate per price.

export const PRICE_RULES = {
  minPurchases: 5,       // a price needs this many sales before it can be called "best"
  minEntityPurchases: 3, // …and this many inside one campaign / ad / day
};

const toUTC = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
export const addDays = (s, n) => new Date(toUTC(s) + n * 86400000).toISOString().slice(0, 10);
const n0 = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
export const ratio = (a, b) => (a == null || b == null || !(b > 0) ? null : a / b);

// ── CSV ──
/** RFC 4180 CSV → array of objects keyed by the header row (handles quotes, "" escapes, CRLF, a UTF-8 BOM). */
export function parseCSV(text) {
  const s = String(text || "").replace(/^﻿/, "");
  const out = [];
  let row = [], field = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((x) => x !== "")) out.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x !== "")) out.push(row);
  const [head, ...rest] = out;
  if (!head) return [];
  const keys = head.map((h) => h.trim());
  return rest.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? "").trim()])));
}

const REQUIRED = ["Payment ID", "Time (IST)", "Amount INR", "Campaign", "Ad set", "Ad", "Campaign ID"];

/**
 * Sales export text → { sales, skipped, from, to }. Keeps only what the analysis needs — never emails / guest IDs.
 * Throws a readable error when columns are missing.
 */
export function readSales(text) {
  const rows = parseCSV(text);
  if (!rows.length) throw new Error("The file is empty.");
  const missing = REQUIRED.filter((k) => !(k in rows[0]));
  if (missing.length) throw new Error(`This doesn't look like the sales export — missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`);
  const sales = [], skipped = { notCaptured: 0, badRow: 0, duplicate: 0 };
  const seen = new Set();
  for (const r of rows) {
    const status = (r.Status || "captured").toLowerCase();
    if (status !== "captured") { skipped.notCaptured++; continue; }
    const amount = Number(r["Amount INR"]);
    const date = (r["Time (IST)"] || "").slice(0, 10);
    if (!(amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { skipped.badRow++; continue; }
    const id = r["Payment ID"];
    if (id && seen.has(id)) { skipped.duplicate++; continue; }
    if (id) seen.add(id);
    sales.push({
      id, date, time: r["Time (IST)"], amount: Math.round(amount * 100) / 100, source: r.Source || "",
      last: { campaign: r.Campaign, campaignId: r["Campaign ID"], adset: r["Ad set"], ad: r.Ad },
      first: { campaign: r["First-touch campaign"] ?? r.Campaign, campaignId: "", adset: r["First-touch ad set"] ?? r["Ad set"], ad: r["First-touch ad"] ?? r.Ad },
    });
  }
  const dates = sales.map((x) => x.date).sort();
  return { sales, skipped, from: dates[0] || null, to: dates[dates.length - 1] || null };
}

// ── matching sales to Meta ──
/** "FY27_A+_Creative_Tests", "FY27_A _Creative_Tests", "FY27_A%2B_Creative_Tests" → "fy27_a_creative_tests" */
export const normName = (s) => {
  let x = String(s || "");
  try { x = decodeURIComponent(x); } catch { /* keep as is */ }
  return x.toLowerCase().replace(/[\s+_]+/g, "_").replace(/^_|_$/g, "");
};
const isId = (s) => /^\d{6,}$/.test(String(s || ""));

/** Lookups over snap.ads: { ad_id: { name, adset, adset_id, campaign_id, campaign } } */
export function buildIndex(ads) {
  const idx = { ads: ads || {}, campaignIds: new Set(), campaignByName: {} };
  for (const a of Object.values(ads || {})) {
    if (!a?.campaign_id) continue;
    idx.campaignIds.add(a.campaign_id);
    if (a.campaign) (idx.campaignByName[normName(a.campaign)] ||= new Set()).add(a.campaign_id);
  }
  return idx;
}

/** One touch of a sale → { campaignId | null, adId | null }. Campaign ID wins, then a unique campaign name. */
export function resolveTouch(t, idx) {
  if (!t) return { campaignId: null, adId: null };
  let campaignId = isId(t.campaignId) ? t.campaignId : null;
  // the "Ad" column is sometimes the Meta ad ID
  if (isId(t.ad) && idx.ads[t.ad]) return { campaignId: idx.ads[t.ad].campaign_id || campaignId, adId: t.ad };
  if (!campaignId && isId(t.campaign) && idx.campaignIds.has(t.campaign)) campaignId = t.campaign;
  if (!campaignId && t.campaign) {
    const hits = idx.campaignByName[normName(t.campaign)];
    if (hits?.size === 1) campaignId = [...hits][0];
  }
  if (!campaignId) return { campaignId: isId(t.campaign) ? t.campaign : null, adId: null };
  // ad by name inside the campaign, narrowed by ad set (ID or name) when given
  if (t.ad) {
    const want = normName(t.ad);
    let cands = Object.entries(idx.ads).filter(([, a]) => a.campaign_id === campaignId && normName(a.name) === want);
    if (cands.length > 1 && t.adset) {
      const narrowed = cands.filter(([, a]) => (isId(t.adset) ? a.adset_id === t.adset : normName(a.adset) === normName(t.adset)));
      if (narrowed.length) cands = narrowed;
    }
    if (cands.length === 1) return { campaignId, adId: cands[0][0] };
  }
  return { campaignId, adId: null };
}

// ── totals ──
const blank = () => ({ purchases: 0, revenue: 0, spend: 0 });
const addT = (t, p, rev, sp) => { t.purchases += p; t.revenue += rev; t.spend += sp; return t; };
/** Totals → ROAS, ad cost per purchase, average price. */
export const metrics = (t) => ({ ...t, roas: ratio(t.revenue, t.spend), cpp: ratio(t.spend, t.purchases), aov: ratio(t.revenue, t.purchases) });

/** Highest (or lowest, with asc) `key` among items with enough purchases; ties → more purchases. */
export function bestBy(list, key, minPurchases, asc = false) {
  return list.filter((x) => x.purchases >= minPurchases && x[key] != null)
    .sort((a, b) => (asc ? a[key] - b[key] : b[key] - a[key]) || b.purchases - a.purchases)[0] || null;
}

/** Give `rows`' spend to `sales` (see the top of the file). Returns spend per sale, same order. */
export function allocate(rows, sales) {
  if (!sales.length) return [];
  const daySpend = {};
  for (const r of rows) daySpend[r.date] = (daySpend[r.date] || 0) + n0(r.spend);
  const perDay = {};
  for (const s of sales) perDay[s.date] = (perDay[s.date] || 0) + 1;
  const idle = Object.entries(daySpend).reduce((a, [d, v]) => a + (perDay[d] ? 0 : v), 0);
  return sales.map((s) => (daySpend[s.date] || 0) / perDay[s.date] + idle / sales.length);
}

/**
 * The analysis. `since`/`until` = the days both sources cover (sales export dates, capped at Meta's last day).
 * touch: "last" | "first" — which attribution to use.
 */
export function priceAnalysis({ sales, daily, ads, since, until, touch = "last", rules = PRICE_RULES }) {
  const idx = buildIndex(ads);
  const rows = (daily || []).filter((r) => r.date >= since && r.date <= until);
  const inRange = (sales || []).filter((s) => s.date >= since && s.date <= until);

  // match each sale
  const matched = inRange.map((s) => ({ ...s, ...resolveTouch(s[touch], idx) }));
  const paid = matched.filter((s) => s.campaignId);
  const organic = matched.filter((s) => !s.campaignId);
  const touchDiffers = inRange.filter((s) => normName(s.last.campaign) !== normName(s.first.campaign) || normName(s.last.ad) !== normName(s.first.ad)).length;

  // Meta rows by campaign → ad
  const byCamp = {};
  for (const r of rows) {
    const cid = idx.ads[r.ad_id]?.campaign_id || "unknown";
    ((byCamp[cid] ||= {})[r.ad_id] ||= []).push(r);
  }

  const records = []; // { ...sale, spend, level: "ad" | "campaign" | "no-spend" }
  const noSale = { spend: 0, ads: 0 };
  const salesByCamp = {};
  for (const s of paid) (salesByCamp[s.campaignId] ||= []).push(s);

  for (const cid of new Set([...Object.keys(byCamp), ...Object.keys(salesByCamp)])) {
    const adRows = byCamp[cid] || {};
    const cs = salesByCamp[cid] || [];
    const byAd = {};
    const unknownAd = [];
    for (const s of cs) (s.adId && adRows[s.adId] ? (byAd[s.adId] ||= []) : unknownAd).push(s);
    // ads with their own sales
    for (const [adId, list] of Object.entries(byAd)) {
      allocate(adRows[adId], list).forEach((sp, i) => records.push({ ...list[i], spend: sp, level: "ad" }));
    }
    // the rest of the campaign's spend → its sales whose ad we couldn't identify, else "no sale"
    const pool = Object.entries(adRows).filter(([adId]) => !byAd[adId]);
    const poolRows = pool.flatMap(([, rs]) => rs);
    const poolSpend = poolRows.reduce((a, r) => a + n0(r.spend), 0);
    if (unknownAd.length) {
      const level = poolSpend > 0 ? "campaign" : "no-spend";
      allocate(poolRows, unknownAd).forEach((sp, i) => records.push({ ...unknownAd[i], adId: null, spend: sp, level }));
    } else {
      noSale.spend += poolSpend;
      noSale.ads += pool.filter(([, rs]) => rs.some((r) => n0(r.spend) > 0)).length;
    }
  }

  // by price (paid sales only)
  const group = (recs) => {
    const by = {};
    for (const r of recs) addT((by[r.amount] ||= blank()), 1, r.amount, r.spend);
    return Object.fromEntries(Object.entries(by).map(([p, t]) => [p, metrics(t)]));
  };
  const prices = [...new Set(paid.map((s) => s.amount))].sort((a, b) => a - b);
  const g = group(records);
  const byPrice = prices.map((p) => {
    const m = g[p] || metrics(blank());
    return { ...m, price: p, share: ratio(m.purchases, paid.length), enough: m.purchases >= rules.minPurchases };
  });

  const metaSpend = rows.reduce((a, r) => a + n0(r.spend), 0);
  const all = metrics(addT(blank(), paid.length, paid.reduce((a, s) => a + s.amount, 0), metaSpend));
  const metaReported = rows.reduce((t, r) => ({ purchases: t.purchases + n0(r.purchases), revenue: t.revenue + n0(r.revenue) }), { purchases: 0, revenue: 0 });
  const organicByPrice = {};
  for (const s of organic) organicByPrice[s.amount] = (organicByPrice[s.amount] || 0) + 1;

  // campaign / ad / day tables: real totals (all their Meta spend, all their sales) + price cells
  const entities = (lvl) => {
    const key = {
      campaign: (x) => x.campaignId,
      ad: (x) => x.adId || `campaign:${x.campaignId}`,
      day: (x) => x.date,
    }[lvl];
    const out = {};
    const get = (id, seed) => (out[id] ||= { id, ...seed, t: blank(), meta: 0, recs: [] });
    const nameOf = (cid) => Object.values(idx.ads).find((a) => a.campaign_id === cid)?.campaign || cid;
    for (const r of rows) {
      const a = idx.ads[r.ad_id] || {};
      const cid = a.campaign_id || "unknown";
      const id = lvl === "campaign" ? cid : lvl === "ad" ? r.ad_id : r.date;
      const e = get(id, { name: lvl === "campaign" ? a.campaign || cid : lvl === "ad" ? a.name || r.ad_id : r.date,
        sub: lvl === "ad" ? [a.campaign, a.adset].filter(Boolean).join(" · ") : null });
      e.t.spend += n0(r.spend); e.meta += n0(r.purchases);
    }
    for (const rec of records) {
      const id = key(rec);
      const e = get(id, {
        name: lvl === "campaign" ? nameOf(rec.campaignId) : lvl === "ad" ? (rec.adId ? idx.ads[rec.adId]?.name || rec.adId : `Ad not identified`) : rec.date,
        sub: lvl === "ad" && !rec.adId ? `${nameOf(rec.campaignId)} · “${rec[touch].ad || "—"}”` : null,
      });
      e.t.purchases += 1; e.t.revenue += rec.amount; e.recs.push(rec);
    }
    return Object.values(out).map((e) => {
      const cells = group(e.recs);
      const list = Object.entries(cells).map(([p, m]) => ({ ...m, price: Number(p) }));
      return { id: e.id, name: e.name, sub: e.sub, ...metrics(e.t), metaPurchases: e.meta, cells, best: bestBy(list, "roas", rules.minEntityPurchases) };
    }).filter((e) => e.spend > 0 || e.purchases > 0);
  };
  const adsList = entities("ad").sort((a, b) => b.spend - a.spend);

  return {
    since, until, touch, prices, byPrice, all, noSale, metaReported, touchDiffers,
    counts: {
      sales: inRange.length, paid: paid.length, organic: organic.length,
      adLevel: records.filter((r) => r.level === "ad").length,
      campaignLevel: records.filter((r) => r.level === "campaign").length,
      noSpend: records.filter((r) => r.level === "no-spend").length,
    },
    organic: { purchases: organic.length, revenue: organic.reduce((a, s) => a + s.amount, 0), byPrice: organicByPrice },
    best: bestBy(byPrice, "roas", rules.minPurchases),
    cheapest: bestBy(byPrice, "cpp", rules.minPurchases, true),
    mostBought: bestBy(byPrice, "purchases", 1),
    campaigns: entities("campaign").sort((a, b) => b.spend - a.spend),
    ads: adsList,
    days: entities("day").sort((a, b) => b.id.localeCompare(a.id)),
    // one dot per identified ad that sold: average price vs ROAS (all its spend)
    scatter: adsList.filter((a) => !String(a.id).startsWith("campaign:") && a.purchases > 0 && a.spend > 0)
      .map((a) => ({ id: a.id, name: a.name, aov: a.aov, roas: a.roas, spend: a.spend, purchases: a.purchases })),
    // check: spend handed to sales + spend with no sale = Meta spend
    unallocated: metaSpend - records.reduce((a, r) => a + r.spend, 0) - noSale.spend,
  };
}
