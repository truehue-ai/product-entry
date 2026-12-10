// Feature Analytics calculations — plain functions over the two daily-summary files the backend writes for the
// Skin Ritual and My Makeup Collection features (public on CloudFront, read through /api/analytics/feature-daily).
// No UI here; /feature-analytics uses it and app/lib/featureAnalytics.test.mjs tests it.
//
//   ritual_daily.json  { updatedAt, totalUsers, days: { "YYYY-MM-DD": RitualDay } }
//   vanity_daily.json  { updatedAt, totalUsers, totalViewers, days: { "YYYY-MM-DD": VanityDay } }
//
// Days are India (IST) calendar days. A day with no activity is MISSING from `days` (not zero), and inside a day only
// non-zero events / habits are listed — every reader here treats "missing" as 0.
// "users" numbers are daily uniques (Redis HyperLogLog, ~0.8% error). Summing them over several days gives
// user-days (one person on 3 days counts 3 times), not unique people — the page labels them that way.
// There's no per-user data, so there's no cohort retention (D1/D7) here — only new vs returning per day.

/**
 * @typedef {{ count?: number, users?: number }} CountUsers
 * @typedef {{ taps?: number, users?: number }} TapsUsers
 * @typedef {{
 *   activeUsers?: number, newUsers?: number, returningUsers?: number, checkinUsers?: number, feelUsers?: number,
 *   habitTaps?: number, habits?: Record<string, TapsUsers>, events?: Record<string, CountUsers>
 * }} RitualDay
 * @typedef {{
 *   viewers?: number, activeUsers?: number, newUsers?: number, returningUsers?: number,
 *   productsAdded?: CountUsers, productsRemoved?: CountUsers,
 *   looksOpened?: CountUsers & { by?: Record<string, number> }, looksSaved?: CountUsers & { by?: Record<string, number> },
 *   addTapsBy?: Record<string, number>, unlockTapsBy?: Record<string, number>, brands?: Record<string, number>,
 *   events?: Record<string, CountUsers>
 * }} VanityDay
 * @typedef {{ updatedAt?: string, totalUsers?: number, totalViewers?: number, days?: Record<string, object> }} FeatureFile
 * @typedef {{ day: string, d: any }} DayRow   d = that day's object, or {} when the day is missing
 * @typedef {{ preset: string, since: string, until: string, days: number, prev: { since: string, until: string } | null }} Range
 */

export const FEATURE_URLS = {
  ritual: "https://d1b9q70hutuatn.cloudfront.net/permanent/analytics/ritual_daily.json",
  vanity: "https://d1b9q70hutuatn.cloudfront.net/permanent/analytics/vanity_daily.json",
};

// ── days ("YYYY-MM-DD", India time) ──
export const istDay = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const toUTC = (s) => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
export const addDays = (s, n) => new Date(toUTC(s) + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 86400000) + 1; // inclusive
export const fmtDay = (s, o = { day: "numeric", month: "short" }) => new Date(toUTC(s)).toLocaleDateString("en-IN", { timeZone: "UTC", ...o });
const isDayKey = (k) => /^\d{4}-\d{2}-\d{2}$/.test(k);

export const RANGES = [["today", "Today"], ["7d", "7 days"], ["30d", "30 days"], ["all", "All"]];

/** First day in the file (or null when it has no days). */
export const firstDay = (file) => Object.keys(file?.days || {}).filter(isDayKey).sort()[0] || null;

/**
 * The selected range plus the previous period of the same length (null for "All" — there's nothing before it).
 * "All" runs from the first day either file has data (`first`) to today.
 * @returns {Range}
 */
export function rangeFor(preset, today, first = null) {
  let since;
  if (preset === "today") since = today;
  else if (preset === "7d") since = addDays(today, -6);
  else if (preset === "30d") since = addDays(today, -29);
  else since = first && first < today ? first : today;
  const days = daysBetween(since, today);
  const prev = preset === "all" ? null : { since: addDays(since, -days), until: addDays(since, -1) };
  return { preset, since, until: today, days, prev };
}

/**
 * Every day from `since` to `until` (inclusive), oldest first. Missing days come back as `{}` so charts and sums
 * see zeros instead of gaps.
 * @returns {DayRow[]}
 */
export function fillDays(days, since, until) {
  if (!since || !until || since > until) return [];
  const out = [];
  for (let day = since; day <= until; day = addDays(day, 1)) out.push({ day, d: days?.[day] || {} });
  return out;
}

// ── safe numbers ──
/** A finite number, or 0 (missing, null, NaN, strings…). */
export const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
/** a / b, or null when b is 0 / missing / the result isn't finite (shown as "–", never NaN or Infinity). */
export const safeDiv = (a, b) => {
  const x = num(a), y = num(b);
  if (!(y > 0)) return null;
  const r = x / y;
  return Number.isFinite(r) ? r : null;
};
/** Change vs the previous period as a fraction (0.25 = +25%), or null when there's no previous value to compare to. */
export const pctChange = (cur, prev) => (prev == null ? null : safeDiv(num(cur) - num(prev), prev));

// ── sums over a range ──
/** Sum of fn(dayObject) over the rows. */
export const sumBy = (rows, fn) => rows.reduce((a, r) => a + num(fn(r.d || {})), 0);

/** Merge { key: number } maps (e.g. brands, looksOpened.by) over the rows. Empty / missing maps are fine. */
export function sumMaps(rows, fn) {
  const out = {};
  for (const r of rows) {
    const m = fn(r.d || {});
    if (!m || typeof m !== "object") continue;
    for (const [k, v] of Object.entries(m)) out[k] = (out[k] || 0) + num(v);
  }
  return out;
}

/** Merge { key: { count|taps, users } } maps (events, habits) over the rows → { key: { count, users } }. */
export function sumCountMaps(rows, fn) {
  const out = {};
  for (const r of rows) {
    const m = fn(r.d || {});
    if (!m || typeof m !== "object") continue;
    for (const [k, v] of Object.entries(m)) {
      const o = (out[k] ||= { count: 0, users: 0 });
      o.count += num(v?.count ?? v?.taps);
      o.users += num(v?.users);
    }
  }
  return out;
}

/** [[key, value], …] sorted biggest first (ties by key), top `n`. */
export const topEntries = (map, n = Infinity) =>
  Object.entries(map || {}).filter(([, v]) => num(v) > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n);

/** Event users on one day ("ritual_open" → events.ritual_open.users), 0 when missing. */
export const evUsers = (d, name) => num(d?.events?.[name]?.users);
export const evCount = (d, name) => num(d?.events?.[name]?.count);

// ── funnels ("approx.": each step is daily uniques summed over the range) ──
/** steps: [[label, value], …] → [{ label, value, ofPrev, ofFirst }] (ratios null when the step before is 0). */
export function funnel(steps) {
  const first = steps[0]?.[1];
  return steps.map(([label, value], i) => ({
    label, value: num(value),
    ofPrev: i === 0 ? null : safeDiv(value, steps[i - 1][1]),
    ofFirst: i === 0 ? null : safeDiv(value, first),
  }));
}

// ── feature-specific summaries ──
/** Skin Ritual numbers for a set of days. */
export function ritualSummary(rows) {
  const opened = sumBy(rows, (d) => evUsers(d, "ritual_open"));
  const checkin = sumBy(rows, (d) => d.checkinUsers);
  const taps = sumBy(rows, (d) => d.habitTaps);
  return {
    active: sumBy(rows, (d) => d.activeUsers),
    opened, checkin, taps,
    newUsers: sumBy(rows, (d) => d.newUsers),
    returning: sumBy(rows, (d) => d.returningUsers),
    feel: sumBy(rows, (d) => d.feelUsers),
    checkinRate: safeDiv(checkin, opened),
    habitsPerCheckin: safeDiv(taps, checkin),
  };
}

/** My Makeup Collection numbers for a set of days. */
export function vanitySummary(rows) {
  const viewers = sumBy(rows, (d) => d.viewers);
  const active = sumBy(rows, (d) => d.activeUsers);
  return {
    viewers, active,
    activation: safeDiv(active, viewers),
    newUsers: sumBy(rows, (d) => d.newUsers),
    returning: sumBy(rows, (d) => d.returningUsers),
    productsAdded: sumBy(rows, (d) => d.productsAdded?.count),
    productsAddedUsers: sumBy(rows, (d) => d.productsAdded?.users),
    productsRemoved: sumBy(rows, (d) => d.productsRemoved?.count),
    looksOpened: sumBy(rows, (d) => d.looksOpened?.count),
    looksSaved: sumBy(rows, (d) => d.looksSaved?.count),
  };
}

// ── labels ──
const HABIT_LABELS = {
  sunscreen: "Sunscreen", reapply: "Reapply sunscreen", water: "Water", skin_drink: "Skin drink", sleep: "Sleep",
  face_wash: "Face wash (PM)", face_wash_am: "Face wash (AM)", moisturise: "Moisturise (PM)", moisturise_am: "Moisturise (AM)",
  move: "Move", outdoors: "Outdoors", no_makeup_in_bed: "No makeup in bed", pillowcase: "Pillowcase",
};
const EVENT_LABELS = {
  ritual_open: "Opened Skin Ritual tab", ritual_onboard_start: "Started setup quiz", ritual_onboard_done: "Finished setup",
  ritual_brief_view: "Viewed daily brief", ritual_habit_log: "Crossed off a habit", ritual_habit_undo: "Un-crossed a habit",
  ritual_reapply_tap: "Tapped “reapply sunscreen”", ritual_skin_feel: "Logged skin feel", ritual_weekly_photo: "Took weekly photo",
  ritual_monthly_view: "Opened monthly view", ritual_pattern_view: "Opened patterns", ritual_share_derm: "Shared with dermatologist",
  ritual_settings_change: "Changed ritual settings",
  vanity_view: "Saw collection on Home", vanity_manage_open: "Opened manage", vanity_add_tap: "Tapped add product",
  vanity_add_open: "Opened add screen", vanity_add_product: "Picked a product to add", vanity_added: "Added a product",
  vanity_remove: "Removed a product", vanity_custom_open: "Opened custom product", vanity_custom_photo: "Took custom product photo",
  vanity_shade_not_accurate: "Said shade not accurate", vanity_shade_fixed: "Fixed a shade", vanity_explore_brands: "Explored brands",
  vanity_unlock_tap: "Tapped unlock more looks", vanity_welcome_later: "Tapped “later” on welcome", vanity_look_open: "Opened a look",
  vanity_look_saved: "Saved a look", vanity_look_deleted: "Deleted a look",
};
/** "face_wash_am" → "Face wash am" (fallback for keys we don't know yet). */
export const humanize = (k) => {
  const s = String(k ?? "").replace(/[_-]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "(none)";
};
export const habitLabel = (k) => HABIT_LABELS[k] || humanize(k);
export const eventLabel = (k) => EVENT_LABELS[k] || humanize(k);

// ── formatting ──
const NF = (d) => new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
/** 12345 → "12,345"; null / NaN / Infinity → "–". */
export const fmtNum = (v, decimals = 0) => (typeof v === "number" && Number.isFinite(v) ? NF(decimals).format(v) : "–");
/** 0.1234 → "12.3%"; null / NaN → "–". */
export const fmtPct = (r) => (typeof r === "number" && Number.isFinite(r) ? `${NF(1).format(r * 100)}%` : "–");
/** 0.25 → "+25.0%", -0.1 → "−10.0%", null → "–". */
export const fmtChange = (r) => (typeof r === "number" && Number.isFinite(r) ? `${r > 0 ? "+" : r < 0 ? "−" : "±"}${NF(1).format(Math.abs(r) * 100)}%` : "–");

/** Whole minutes since `updatedAt` (ISO, any offset), or null when it's missing / unreadable. */
export function minutesAgo(updatedAt, now = Date.now()) {
  const t = Date.parse(updatedAt || "");
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 60000)) : null;
}
/** "just now" / "12 min ago" / "3 h ago" / "2 days ago", or "" when unknown. */
export function agoText(updatedAt, now = Date.now()) {
  const m = minutesAgo(updatedAt, now);
  if (m == null) return "";
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.floor(h / 24)} days ago`;
}
/** updatedAt shown in India time, e.g. "23 Nov, 3:52 pm IST". */
export const fmtIST = (iso) => {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "";
  return `${new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })} IST`;
};

// ── raw events table + CSV ──
/** All event names that appear in the rows, most used first. */
export const eventNames = (rows) => topEntries(Object.fromEntries(
  Object.entries(sumCountMaps(rows, (d) => d.events)).map(([k, v]) => [k, v.count])));

/** One row per day: { day, "<event>.count": n, "<event>.users": n, … } for every event in `names`. */
export function eventsTable(rows, names) {
  return rows.map(({ day, d }) => {
    const o = { day };
    for (const n of names) { o[`${n}.count`] = evCount(d, n); o[`${n}.users`] = evUsers(d, n); }
    return o;
  });
}

/** CSV text (RFC 4180 quoting). cols: [[key, header], …]. */
export function toCSV(rows, cols) {
  const q = (v) => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.map(([, h]) => q(h)).join(","), ...rows.map((r) => cols.map(([k]) => q(r[k])).join(","))].join("\n");
}
