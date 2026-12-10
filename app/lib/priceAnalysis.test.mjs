// Unit tests for the Meta Ads price analysis. Run: node --test app/lib/priceAnalysis.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCSV, readSales, normName, buildIndex, resolveTouch, allocate, priceAnalysis, bestBy, metrics } from "./priceAnalysis.js";

const HEAD = '﻿"Payment ID","Time (IST)","Amount INR","Currency","Status","Source","Campaign","Ad set","Ad","Campaign ID","First-touch campaign","First-touch ad set","First-touch ad","Guest ID","Email"';
const line = (id, time, amt, camp, adset, ad, cid, ft = [camp, adset, ad], status = "captured") =>
  [id, time, amt, "INR", status, "meta", camp, adset, ad, cid, ...ft, "G1", "someone@example.com"].map((v) => `"${v}"`).join(",");

const ADS = {
  "8000111": { name: "testimonial", adset: "West set", adset_id: "7000051", campaign_id: "9000001", campaign: "fy27_A_Winning_west" },
  "8000112": { name: "static", adset: "West set", adset_id: "7000051", campaign_id: "9000001", campaign: "fy27_A_Winning_west" },
  "8000211": { name: "A+_Creative_Test_Static_Reviews", adset: "Reviews", adset_id: "7000061", campaign_id: "9000002", campaign: "FY27_A+_Creative_Tests" },
  "8000212": { name: "Other ad", adset: "Other", adset_id: "7000062", campaign_id: "9000002", campaign: "FY27_A+_Creative_Tests" },
  "8000311": { name: "never sold", adset: "X", adset_id: "7000071", campaign_id: "9000003", campaign: "Cold" },
};
const d = (date, ad_id, spend, purchases = 0) => ({ date, ad_id, spend, impressions: 1, clicks: 1, linkClicks: 1, lpv: 1, purchases, revenue: purchases * 249 });
const DAILY = [
  d("2026-11-20", "8000111", 300, 1), d("2026-11-21", "8000111", 300, 1), d("2026-11-22", "8000111", 100, 0), // 8000111 idle ₹100 on the 22nd
  d("2026-11-20", "8000112", 50), d("2026-11-21", "8000112", 50),                                          // 8000112 never matched → 9000001 has no unidentified sales → no sale
  d("2026-11-20", "8000211", 200, 1),
  d("2026-11-21", "8000212", 400, 1),                                                                   // 9000002's other ad → goes to 9000002's unidentified sale
  d("2026-11-20", "8000311", 150),                                                                      // c3: no sales at all
  d("2026-10-01", "8000111", 999, 1),                                                                   // outside the window
];
const CSV = [
  HEAD,
  line("p1", "2026-11-20 10:00:00", "199.00", "fy27_A_Winning_west", "7000051", "testimonial", "9000001"),
  line("p2", "2026-11-21 11:00:00", "249.00", "fy27_A_Winning_west", "7000051", "8000111", "9000001"),                 // ad given as its ID
  line("p3", "2026-11-21 12:00:00", "249.00", "fy27_A_Winning_west", "7000051", "testimonial", "9000001"),
  line("p4", "2026-11-20 13:00:00", "299.00", "FY27_A%2B_Creative_Tests", "Reviews", "A%2B_Creative_Test_Static_Reviews", ""), // name only, URL-encoded
  line("p5", "2026-11-21 14:00:00", "375.00", "FY27_A _Creative_Tests", "", "mystery_ad", ""),             // campaign by name, ad unknown
  line("p6", "2026-11-21 15:00:00", "199.00", "", "", "link_in_bio", ""),                                    // organic
  line("p7", "2026-11-21 16:00:00", "199.00", "fy27_A_Winning_west", "7000051", "testimonial", "9000001", ["Cold", "X", "never sold"]),
  line("p8", "2026-11-21 17:00:00", "249.00", "fy27_A_Winning_west", "7000051", "testimonial", "9000001", undefined, "failed"),
].join("\r\n");

test("CSV parsing: BOM, quotes, CRLF, escaped quotes", () => {
  assert.deepEqual(parseCSV('﻿"a","b"\r\n"1","x, ""y"""\r\n'), [{ a: "1", b: 'x, "y"' }]);
  assert.deepEqual(parseCSV(""), []);
});

test("readSales keeps captured sales and drops emails / guest IDs", () => {
  const r = readSales(CSV);
  assert.equal(r.sales.length, 7);
  assert.equal(r.skipped.notCaptured, 1);
  assert.deepEqual([r.from, r.to], ["2026-11-20", "2026-11-21"]);
  assert.equal(JSON.stringify(r.sales).includes("example.com"), false);
  assert.equal(JSON.stringify(r.sales).includes("G1"), false);
  assert.throws(() => readSales('"a","b"\n"1","2"'), /missing columns/);
});

test("names match across spellings", () => {
  assert.equal(normName("FY27_A+_Creative_Tests"), normName("FY27_A _Creative_Tests"));
  assert.equal(normName("FY27_A%2B_Creative_Tests"), normName("FY27_A+_Creative_Tests"));
});

test("resolving a sale to its Meta ad / campaign", () => {
  const idx = buildIndex(ADS);
  assert.deepEqual(resolveTouch({ campaign: "x", campaignId: "9000001", adset: "7000051", ad: "testimonial" }, idx), { campaignId: "9000001", adId: "8000111" });
  assert.deepEqual(resolveTouch({ campaign: "x", campaignId: "", adset: "", ad: "8000211" }, idx), { campaignId: "9000002", adId: "8000211" });
  assert.deepEqual(resolveTouch({ campaign: "FY27_A%2B_Creative_Tests", campaignId: "", adset: "Reviews", ad: "A%2B_Creative_Test_Static_Reviews" }, idx), { campaignId: "9000002", adId: "8000211" });
  assert.deepEqual(resolveTouch({ campaign: "FY27_A _Creative_Tests", campaignId: "", adset: "", ad: "mystery_ad" }, idx), { campaignId: "9000002", adId: null });
  assert.deepEqual(resolveTouch({ campaign: "", campaignId: "", adset: "", ad: "link_in_bio" }, idx), { campaignId: null, adId: null });
});

test("allocate: day share + idle-day share", () => {
  const rows = [d("2026-11-20", "a", 300), d("2026-11-21", "a", 300), d("2026-11-22", "a", 100)];
  const sales = [{ date: "2026-11-20" }, { date: "2026-11-21" }, { date: "2026-11-21" }];
  assert.deepEqual(allocate(rows, sales).map((x) => Math.round(x * 100) / 100), [333.33, 183.33, 183.33]);
  assert.deepEqual(allocate(rows, []), []);
});

const run = (touch = "last") => priceAnalysis({ sales: readSales(CSV).sales, daily: DAILY, ads: ADS, since: "2026-11-20", until: "2026-11-22", touch });

test("every sale carries spend; nothing lost or double counted", () => {
  const r = run();
  assert.equal(r.counts.paid, 6);
  assert.equal(r.counts.organic, 1);
  assert.equal(r.counts.adLevel, 5);        // p1, p2, p3, p7 → ad 8000111; p4 → ad 8000211
  assert.equal(r.counts.campaignLevel, 1);  // p5 → 9000002's other ad spend
  // ad 111: ₹700 over 4 sales: 20th ₹300 (p1), 21st ₹300 / 3 (p2, p3, p7), + ₹100 idle / 4
  const p199 = r.byPrice.find((p) => p.price === 199);
  assert.equal(p199.purchases, 2);                       // p1, p7
  assert.ok(Math.abs(p199.spend - (300 + 25 + 100 + 25)) < 1e-9);
  const p375 = r.byPrice.find((p) => p.price === 375);
  assert.equal(p375.spend, 400);                         // 9000002's ad 8000212 spend
  assert.deepEqual(r.noSale, { spend: 100 + 150, ads: 2 }); // ad 8000112 + ad 8000311
  assert.ok(Math.abs(r.unallocated) < 1e-9);
  assert.equal(r.all.spend, 700 + 100 + 200 + 400 + 150);
  assert.equal(r.all.revenue, 199 + 249 + 249 + 299 + 375 + 199);
  assert.equal(r.organic.byPrice[199], 1);
  assert.equal(r.touchDiffers, 1);
});

test("first touch moves p7 to the Cold campaign", () => {
  const r = run("first");
  const cold = r.campaigns.find((c) => c.id === "9000003");
  assert.equal(cold.purchases, 1);
  assert.equal(cold.spend, 150);
  assert.equal(r.noSale.ads, 1); // only ad 8000112 now
});

test("tables by campaign / ad / day", () => {
  const r = run();
  const west = r.campaigns.find((c) => c.id === "9000001");
  assert.equal(west.spend, 800);           // incl. ad 8000112
  assert.equal(west.purchases, 4);
  assert.equal(west.metaPurchases, 2);
  assert.equal(west.cells[249].purchases, 2);
  assert.ok(r.ads.some((a) => a.id === "campaign:9000002" && a.purchases === 1));
  assert.equal(r.days[0].id, "2026-11-22");
  assert.equal(r.scatter.length, 2);       // ads 8000111 and 8000211
});

test("best / divide-by-zero / empty", () => {
  const list = [{ price: 199, roas: 1.2, purchases: 10 }, { price: 299, roas: 1.5, purchases: 4 }, { price: 249, roas: 1.5, purchases: 6 }];
  assert.equal(bestBy(list, "roas", 5).price, 249);
  assert.equal(bestBy(list, "cpp", 1, true), null);
  assert.equal(metrics({ purchases: 0, revenue: 0, spend: 0 }).roas, null);
  const e = priceAnalysis({ sales: [], daily: [], ads: {}, since: "2026-11-20", until: "2026-11-22" });
  assert.equal(e.best, null);
  assert.deepEqual(e.byPrice, []);
});
