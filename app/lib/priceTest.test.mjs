// Unit tests for the price test (A/B) analysis. Run: node --test app/lib/priceTest.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readVisitors, normCdf, compareRates, compareMeans, visitorsNeeded, priceTest } from "./priceTest.js";

const HEAD = '﻿"Visitor ID","First shown (IST)","Last activity (IST)","Price group","Price test version","Scratch price shown INR","Gift price shown INR","Gift accepted","Full price shown after timer INR","Lowest price shown INR","Opened checkout","Checkout price INR","Bought","Amount paid INR","Payment ID","Paid at (IST)"';
const v = (id, day, group, scratch, gift, lowest, checkout, bought, paid = "", pay = "") =>
  [id, `${day} 10:00:00`, `${day} 10:05:00`, group, "v4", scratch, gift, gift && bought ? "Yes" : "No", "", lowest, checkout, checkout === "Yes" ? lowest : "", bought, paid, pay, bought === "Yes" ? `${day} 10:04:00` : ""]
    .map((x) => `"${x}"`).join(",");

// A: 10 visitors, 3 buy (249, 249, 199 gift) · B: 10 visitors, 1 buys (375)
const CSV = [
  HEAD,
  v("v1", "2026-11-21", "A", "249", "", "249", "Yes", "Yes", "249.00", "pay_1"),
  v("v2", "2026-11-21", "A", "249", "", "249", "Yes", "Yes", "249.00", "pay_2"),
  v("v3", "2026-11-22", "A", "249", "199", "199", "Yes", "Yes", "199.00", "pay_3"),
  v("v4", "2026-11-22", "A", "249", "199", "199", "Yes", "No"),
  ...Array.from({ length: 6 }, (_, i) => v(`va${i}`, "2026-11-22", "A", "249", "", "249", "No", "No")),
  v("w1", "2026-11-21", "B", "375", "", "375", "Yes", "Yes", "375.00", "pay_4"),
  v("w2", "2026-11-21", "B", "375", "299", "299", "Yes", "No"),
  ...Array.from({ length: 8 }, (_, i) => v(`wb${i}`, "2026-11-22", "B", "375", "", "375", "No", "No")),
].join("\r\n");
// sales export rows (readSales shape): pay_1, pay_4 from ads; pay_2 organic; pay_3 not in the sales file
const SALES = [
  { id: "pay_1", last: { campaign: "West", campaignId: "9000001" } },
  { id: "pay_2", last: { campaign: "", campaignId: "" } },
  { id: "pay_4", last: { campaign: "North", campaignId: "9000002" } },
];

test("readVisitors keeps what's needed and no visitor IDs", () => {
  const r = readVisitors(CSV);
  assert.equal(r.visitors.length, 20);
  assert.deepEqual([r.from, r.to], ["2026-11-21", "2026-11-22"]);
  assert.equal(JSON.stringify(r.visitors).includes('"va0"'), false);
  assert.equal(r.visitors[0].paid, 249);
  assert.equal(r.visitors[3].paid, 0);
  assert.throws(() => readVisitors('"a"\n"1"'), /missing columns/);
});

test("statistics helpers", () => {
  assert.ok(Math.abs(normCdf(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(normCdf(1.96) - 0.975) < 1e-4);
  const r = compareRates(50, 500, 25, 500); // 10% vs 5%
  assert.ok(Math.abs(r.diff - 0.05) < 1e-12);
  assert.ok(r.p < 0.01);
  assert.equal(compareRates(1, 0, 1, 10), null);
  const same = compareMeans({ n: 4, sum: 4, sumSq: 4 }, { n: 4, sum: 4, sumSq: 4 }); // all 1s: no variance
  assert.equal(same.diff, 0);
  assert.equal(same.p, null);
  assert.ok(visitorsNeeded({ n: 100, sum: 1000, sumSq: 50000 }, { n: 100, sum: 800, sumSq: 40000 }, 2) > 100);
});

test("groups: conversion, revenue per visitor, ROAS from a visitor-share of spend", () => {
  const r = priceTest(readVisitors(CSV).visitors, { sales: SALES, adSpend: 1000 });
  const A = r.groups.find((g) => g.group === "A"), B = r.groups.find((g) => g.group === "B");
  assert.equal(A.n, 10); assert.equal(A.buyers, 3); assert.equal(A.conv, 0.3);
  assert.equal(A.revenue, 697); assert.ok(Math.abs(A.rpv - 69.7) < 1e-9);
  assert.equal(A.checkout, 4); assert.equal(A.checkoutToBuy, 0.75);
  assert.equal(A.giftShown, 2); assert.equal(A.giftAccepted, 1);
  assert.equal(A.scratchPrice, 249); assert.equal(A.giftPrice, 199);
  assert.equal(B.conv, 0.1); assert.equal(B.rpv, 37.5);
  // ad revenue: A only pay_1 (249); B pay_4 (375). Spend by visitor share: 50 / 50
  assert.equal(A.adRevenue, 249); assert.equal(A.spend, 500); assert.ok(Math.abs(A.roas - 0.498) < 1e-9);
  assert.equal(B.roas, 0.75);
  assert.equal(r.compare.winner, "A");
  assert.ok(Math.abs(r.compare.lift - (69.7 - 37.5) / 37.5) < 1e-9);
  assert.equal(r.checks.buyersNotInSales, 1); // pay_3
});

test("by lowest price shown, per day, per version", () => {
  const r = priceTest(readVisitors(CSV).visitors);
  const a199 = r.lowest.find((x) => x.group === "A" && x.price === 199);
  assert.equal(a199.n, 2); assert.equal(a199.buyers, 1); assert.equal(a199.gift, true);
  const a249 = r.lowest.find((x) => x.group === "A" && x.price === 249);
  assert.equal(a249.gift, false); assert.equal(a249.conv, 2 / 8);
  assert.equal(r.daily.length, 2);
  assert.equal(r.daily[0].groups.A.buyers, 2);
  assert.equal(r.versions[0].key, "v4");
  assert.equal(r.groups.find((g) => g.group === "A").roas, null); // no spend given
});

test("date filter and empty input", () => {
  const r = priceTest(readVisitors(CSV).visitors, { since: "2026-11-22" });
  assert.equal(r.total.n, 16); // 8 A + 8 B on the 22nd
  const e = priceTest([]);
  assert.equal(e.compare, null);
  assert.equal(e.total.conv, null);
});
