// Unit tests for the Feature Analytics calculations. Run: node --test app/lib/featureAnalytics.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays, daysBetween, rangeFor, fillDays, firstDay, num, safeDiv, pctChange, sumBy, sumMaps, sumCountMaps, topEntries,
  funnel, ritualSummary, vanitySummary, habitLabel, eventLabel, fmtNum, fmtPct, fmtChange, minutesAgo, agoText,
  eventNames, eventsTable, toCSV,
} from "./featureAnalytics.js";

const TODAY = "2026-11-23";

// Shaped like the live files: days missing when nothing happened, only non-zero events / habits listed
const RITUAL = {
  updatedAt: "2026-11-23T15:52:32+05:30",
  totalUsers: 14,
  days: {
    "2026-11-20": { activeUsers: 3, newUsers: 1, returningUsers: 2, checkinUsers: 2, habitTaps: 5,
      habits: { sunscreen: { taps: 3, users: 2 }, water: { taps: 2, users: 1 } },
      events: { ritual_open: { count: 3, users: 3 }, ritual_habit_log: { count: 5, users: 2 } } },
    // 21 and 22 missing = no activity
    "2026-11-23": { activeUsers: 14, newUsers: 14, returningUsers: 0, checkinUsers: 2, feelUsers: 0, habitTaps: 9,
      habits: { sunscreen: { taps: 2, users: 2 }, water: { taps: 1, users: 1 } },
      events: { ritual_open: { count: 3, users: 3 }, ritual_onboard_start: { count: 18, users: 14 } } },
  },
};
const VANITY = {
  updatedAt: "2026-11-23T15:50:00+05:30", totalUsers: 0, totalViewers: 20,
  days: {
    "2026-11-23": { viewers: 20, activeUsers: 0, newUsers: 0, returningUsers: 0,
      productsAdded: { count: 0, users: 0 }, productsRemoved: { count: 0, users: 0 },
      looksOpened: { count: 0, users: 0, by: { suggested: 0, saved: 0, create: 0 } }, looksSaved: { count: 0, users: 0, by: {} },
      addTapsBy: {}, unlockTapsBy: {}, brands: {}, events: { vanity_view: { count: 20, users: 20 } } },
  },
};

test("day helpers", () => {
  assert.equal(addDays("2026-11-30", 1), "2026-12-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(daysBetween(TODAY, TODAY), 1);
  assert.equal(daysBetween("2026-11-17", TODAY), 7);
  assert.equal(firstDay(RITUAL), "2026-11-20");
  assert.equal(firstDay({ days: {} }), null);
  assert.equal(firstDay(null), null);
});

test("ranges + previous period of the same length", () => {
  assert.deepEqual(rangeFor("today", TODAY), { preset: "today", since: TODAY, until: TODAY, days: 1, prev: { since: "2026-11-22", until: "2026-11-22" } });
  const w = rangeFor("7d", TODAY);
  assert.deepEqual([w.since, w.until, w.days], ["2026-11-17", TODAY, 7]);
  assert.deepEqual(w.prev, { since: "2026-11-10", until: "2026-11-16" });
  assert.equal(daysBetween(w.prev.since, w.prev.until), 7);
  const m = rangeFor("30d", TODAY);
  assert.deepEqual([m.since, m.days, m.prev.since, m.prev.until], ["2026-10-25", 30, "2026-09-25", "2026-10-24"]);
  // All: from the first day with data, no comparison
  const all = rangeFor("all", TODAY, "2026-11-20");
  assert.deepEqual([all.since, all.days, all.prev], ["2026-11-20", 4, null]);
  // All with no data at all: just today
  assert.equal(rangeFor("all", TODAY, null).since, TODAY);
});

test("fillDays: missing days become {} so sums / charts see zeros", () => {
  const rows = fillDays(RITUAL.days, "2026-11-19", TODAY);
  assert.deepEqual(rows.map((r) => r.day), ["2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23"]);
  assert.deepEqual(rows[0].d, {});
  assert.deepEqual(rows[2].d, {});
  assert.equal(rows[1].d.habitTaps, 5);
  // across a month end
  assert.equal(fillDays({}, "2026-11-29", "2026-12-02").length, 4);
  // no file / bad range
  assert.equal(fillDays(undefined, "2026-11-22", TODAY).length, 2);
  assert.deepEqual(fillDays({}, TODAY, "2026-11-22"), []);
});

test("sums over a range", () => {
  const rows = fillDays(RITUAL.days, "2026-11-17", TODAY);
  assert.equal(sumBy(rows, (d) => d.habitTaps), 14);
  assert.equal(sumBy(rows, (d) => d.newUsers), 15);
  assert.equal(sumBy(rows, (d) => d.feelUsers), 0); // listed as 0 on one day, missing on the rest
  assert.deepEqual(sumCountMaps(rows, (d) => d.habits), { sunscreen: { count: 5, users: 4 }, water: { count: 3, users: 2 } });
  assert.deepEqual(sumCountMaps(rows, (d) => d.events).ritual_open, { count: 6, users: 6 });
  assert.deepEqual(sumMaps([{ d: { brands: { mac: 3 } } }, { d: { brands: { mac: 1, nykaa: 2 } } }, { d: {} }, { d: { brands: {} } }], (d) => d.brands),
    { mac: 4, nykaa: 2 });
  assert.deepEqual(topEntries({ a: 1, b: 5, c: 0, d: 5 }, 2), [["b", 5], ["d", 5]]);
});

test("previous-period comparison", () => {
  const r = rangeFor("today", TODAY);
  const cur = ritualSummary(fillDays(RITUAL.days, r.since, r.until));
  const prev = ritualSummary(fillDays(RITUAL.days, r.prev.since, r.prev.until)); // 22 Nov: no activity
  assert.equal(cur.checkin, 2);
  assert.equal(prev.checkin, 0);
  assert.equal(pctChange(cur.checkin, prev.checkin), null); // vs 0 → no % (shown as "–")
  assert.equal(pctChange(9, 6), 0.5);
  assert.equal(pctChange(3, 6), -0.5);
  assert.equal(pctChange(0, 0), null);
  assert.equal(pctChange(5, null), null); // "All": nothing to compare
});

test("divide-by-zero never gives NaN / Infinity", () => {
  assert.equal(safeDiv(5, 0), null);
  assert.equal(safeDiv(0, 0), null);
  assert.equal(safeDiv(5, undefined), null);
  assert.equal(safeDiv(NaN, 2), 0);
  assert.equal(safeDiv(1, 4), 0.25);
  assert.equal(num(NaN), 0);
  assert.equal(num("3"), 0);
  const empty = ritualSummary(fillDays({}, "2026-11-17", TODAY));
  assert.equal(empty.checkinRate, null);
  assert.equal(empty.habitsPerCheckin, null);
  assert.equal(fmtPct(empty.checkinRate), "–");
  assert.equal(fmtNum(empty.habitsPerCheckin, 1), "–");
  const v = vanitySummary(fillDays(VANITY.days, TODAY, TODAY));
  assert.equal(v.viewers, 20);
  assert.equal(v.activation, 0); // 0 of 20 is a real 0%, not "–"
  assert.equal(vanitySummary([]).activation, null);
});

test("today's numbers match the raw JSON", () => {
  const r = ritualSummary(fillDays(RITUAL.days, TODAY, TODAY));
  assert.equal(r.checkin, RITUAL.days[TODAY].checkinUsers);
  assert.equal(r.opened, RITUAL.days[TODAY].events.ritual_open.users);
  assert.equal(r.checkinRate, 2 / 3);
  assert.equal(r.habitsPerCheckin, 4.5);
  assert.equal(vanitySummary(fillDays(VANITY.days, TODAY, TODAY)).viewers, VANITY.days[TODAY].viewers);
});

test("funnel step-to-step %", () => {
  const f = funnel([["Saw", 20], ["Tapped add", 5], ["Added", 0], ["Opened look", 0]]);
  assert.deepEqual(f.map((s) => s.ofPrev), [null, 0.25, 0, null]);
  assert.deepEqual(f.map((s) => s.ofFirst), [null, 0.25, 0, 0]);
});

test("labels and formatting", () => {
  assert.equal(habitLabel("face_wash_am"), "Face wash (AM)");
  assert.equal(habitLabel("skin_drink"), "Skin drink");
  assert.equal(habitLabel("no_makeup_in_bed"), "No makeup in bed");
  assert.equal(habitLabel("brand_new_habit"), "Brand new habit");
  assert.equal(eventLabel("ritual_open"), "Opened Skin Ritual tab");
  assert.equal(fmtNum(1234567), "1,234,567");
  assert.equal(fmtNum(4.5, 1), "4.5");
  assert.equal(fmtNum(NaN), "–");
  assert.equal(fmtPct(0.12345), "12.3%");
  assert.equal(fmtChange(0.5), "+50.0%");
  assert.equal(fmtChange(-0.1), "−10.0%");
  assert.equal(fmtChange(null), "–");
});

test("updated X min ago", () => {
  const now = Date.parse("2026-11-23T16:04:40+05:30");
  assert.equal(minutesAgo(RITUAL.updatedAt, now), 12);
  assert.equal(agoText(RITUAL.updatedAt, now), "12 min ago");
  assert.equal(agoText("2026-11-23T16:04:10+05:30", now), "just now");
  assert.equal(agoText("2026-11-23T13:00:00+05:30", now), "3 h ago");
  assert.equal(minutesAgo(undefined, now), null);
  assert.equal(agoText("garbage", now), "");
});

test("events table + CSV", () => {
  const rows = fillDays(RITUAL.days, "2026-11-22", TODAY);
  const names = eventNames(rows);
  assert.deepEqual(names.map(([n]) => n), ["ritual_onboard_start", "ritual_open"]);
  const t = eventsTable(rows, names.map(([n]) => n));
  assert.deepEqual(t[0], { day: "2026-11-22", "ritual_onboard_start.count": 0, "ritual_onboard_start.users": 0, "ritual_open.count": 0, "ritual_open.users": 0 });
  assert.equal(t[1]["ritual_onboard_start.users"], 14);
  const csv = toCSV([{ a: 1, b: 'say "hi", ok' }], [["a", "A"], ["b", "B"]]);
  assert.equal(csv, 'A,B\n1,"say ""hi"", ok"');
});
