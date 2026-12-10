"use client";

// My Makeup Collection tab of /feature-analytics. All numbers come from vanity_daily.json via app/lib/featureAnalytics.js.
// viewers = saw the collection section on Home; activeUsers = did anything beyond seeing it.

import { useMemo } from "react";
import { fillDays, sumMaps, vanitySummary, pctChange, evUsers, funnel, topEntries, humanize, fmtPct } from "../lib/featureAnalytics";
import { Section, Kpi, DailyLines, StackedDaily, HBars, Funnel, EventsTable, C1, C2 } from "./ui";

const bars = (map, n) => topEntries(map, n).map(([k, v]) => ({ key: k, label: humanize(k), values: [v] }));
// brand keys come as the app stores them (e.g. "mac"): title-case each word for display
const BRAND = (k) => String(k).split(/[\s_]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ") || "(none)";

export default function CollectionTab({ file, range, rangeLabel, prevLabel }) {
  const rows = useMemo(() => fillDays(file.days, range.since, range.until), [file, range]);
  const prevRows = useMemo(() => (range.prev ? fillDays(file.days, range.prev.since, range.prev.until) : null), [file, range]);
  const cur = useMemo(() => vanitySummary(rows), [rows]);
  const prev = useMemo(() => (prevRows ? vanitySummary(prevRows) : null), [prevRows]);
  const ch = (k) => (prev ? pctChange(cur[k], prev[k]) : null);
  const multi = rows.length > 1;
  const sumNote = multi ? "Daily uniques added up over the days" : null;

  const daily = useMemo(() => rows.map(({ day, d }) => ({
    day, viewers: d.viewers || 0, active: d.activeUsers || 0, newUsers: d.newUsers || 0, returning: d.returningUsers || 0,
  })), [rows]);

  const steps = useMemo(() => funnel([
    ["Saw collection on Home", "vanity_view"], ["Tapped add product", "vanity_add_tap"], ["Added a product", "vanity_added"],
    ["Opened a look", "vanity_look_open"], ["Saved a look", "vanity_look_saved"],
  ].map(([label, ev]) => [label, rows.reduce((a, r) => a + evUsers(r.d, ev), 0)])), [rows]);

  const looksBy = useMemo(() => bars(sumMaps(rows, (d) => d.looksOpened?.by)), [rows]);
  const brands = useMemo(() => topEntries(sumMaps(rows, (d) => d.brands), 10).map(([k, v]) => ({ key: k, label: BRAND(k), values: [v] })), [rows]);
  const addBy = useMemo(() => bars(sumMaps(rows, (d) => d.addTapsBy)), [rows]);
  const unlockBy = useMemo(() => bars(sumMaps(rows, (d) => d.unlockTapsBy)), [rows]);
  const one = (label) => [{ key: "v", label, color: C1 }];

  return (
    <>
      <div className="fa-kpis">
        <Kpi label="Viewers" value={cur.viewers} change={ch("viewers")} prevLabel={prevLabel} sub={sumNote || "Saw the collection on Home"} />
        <Kpi label="Active users" value={cur.active} change={ch("active")} prevLabel={prevLabel} sub={sumNote || "Did anything beyond seeing it"} />
        <Kpi label="Activation rate" value={fmtPct(cur.activation)} change={prev ? pctChange(cur.activation, prev.activation) : null}
          prevLabel={prevLabel} sub="Active users ÷ viewers" />
        <Kpi label="Products added" value={cur.productsAdded} change={ch("productsAdded")} prevLabel={prevLabel}
          sub={cur.productsRemoved ? `${cur.productsRemoved.toLocaleString("en-US")} removed` : null} />
        <Kpi label="Looks opened" value={cur.looksOpened} change={ch("looksOpened")} prevLabel={prevLabel} />
        <Kpi label="Looks saved" value={cur.looksSaved} change={ch("looksSaved")} prevLabel={prevLabel} />
        <Kpi label="Total viewers ever" value={file.totalViewers ?? null} showChange={false} sub="Ever saw the collection on Home" />
        <Kpi label="Total users ever" value={file.totalUsers ?? null} showChange={false} sub="Ever did something in the collection" />
      </div>

      <div className="fa-two">
        <Section title="Viewers vs active users" sub={`${rangeLabel}. Daily uniques (~0.8% error).`}>
          <DailyLines data={daily} series={[
            { key: "viewers", label: "Saw it on Home", color: C1 },
            { key: "active", label: "Did something", color: C2 },
          ]} />
        </Section>
        <Section title="New vs returning" sub="Among active users. New = first day ever doing something in the collection. No D1/D7 retention: the file has no per-user history.">
          <StackedDaily data={daily} series={[
            { key: "newUsers", label: "New", color: C1 },
            { key: "returning", label: "Returning", color: C2 },
          ]} />
        </Section>
      </div>

      <Section title="Funnel (approx.)" sub="Unique users per day for each step, added up over the range, so people can count on more than one day. Read the % as a rough guide.">
        <Funnel steps={steps} />
      </Section>

      <div className="fa-two">
        <Section title="Where looks are opened from" sub={`Looks opened, by source · ${rangeLabel}`}>
          <HBars items={looksBy} series={one("Looks opened")} empty="No looks opened in this range." />
        </Section>
        <Section title="Top brands added" sub={`Products added, top 10 brands · ${rangeLabel}`}>
          <HBars items={brands} series={one("Products added")} empty="No products added in this range." />
        </Section>
      </div>

      <div className="fa-two">
        <Section title="Where “add product” was tapped" sub="Add taps, by where in the app">
          <HBars items={addBy} series={one("Add taps")} empty="No add taps in this range." />
        </Section>
        <Section title="“Unlock more looks” taps" sub="Which suggestion was tapped">
          <HBars items={unlockBy} series={one("Unlock taps")} empty="No unlock taps in this range." />
        </Section>
      </div>

      <EventsTable rows={rows} filename={`makeup-collection-events_${range.since}_${range.until}.csv`} />
    </>
  );
}
