"use client";

// Skin Ritual tab of /feature-analytics. All numbers come from ritual_daily.json via app/lib/featureAnalytics.js.
// Note: activeUsers counts everyone who did ANY ritual event — including just starting the setup quiz — so the
// "real" daily users of the tracker are ritual_open users (opened the tab) and checkinUsers (crossed off a habit).

import { useMemo } from "react";
import {
  fillDays, sumCountMaps, ritualSummary, pctChange, evUsers, funnel, topEntries, habitLabel, safeDiv, fmtNum, fmtPct,
} from "../lib/featureAnalytics";
import { Section, Kpi, DailyLines, StackedDaily, HBars, Funnel, EventsTable, C1, C2, C3 } from "./ui";

export default function RitualTab({ file, range, rangeLabel, prevLabel }) {
  const rows = useMemo(() => fillDays(file.days, range.since, range.until), [file, range]);
  const prevRows = useMemo(() => (range.prev ? fillDays(file.days, range.prev.since, range.prev.until) : null), [file, range]);
  const cur = useMemo(() => ritualSummary(rows), [rows]);
  const prev = useMemo(() => (prevRows ? ritualSummary(prevRows) : null), [prevRows]);
  const ch = (k) => (prev ? pctChange(cur[k], prev[k]) : null);
  const today = range.preset === "today";
  const multi = rows.length > 1;
  const sumNote = multi ? "Daily uniques added up over the days (a person on 3 days counts 3 times)" : null;

  const daily = useMemo(() => rows.map(({ day, d }) => ({
    day,
    active: d.activeUsers || 0,
    opened: evUsers(d, "ritual_open"),
    checkin: d.checkinUsers || 0,
    newUsers: d.newUsers || 0,
    returning: d.returningUsers || 0,
    checkinRate: (() => { const r = safeDiv(d.checkinUsers, evUsers(d, "ritual_open")); return r == null ? null : r * 100; })(),
    habitsPer: safeDiv(d.habitTaps, d.checkinUsers),
  })), [rows]);

  const setup = useMemo(() => funnel([
    ["Started setup quiz", rows.reduce((a, r) => a + evUsers(r.d, "ritual_onboard_start"), 0)],
    ["Finished setup", rows.reduce((a, r) => a + evUsers(r.d, "ritual_onboard_done"), 0)],
    ["Crossed off a habit", rows.reduce((a, r) => a + evUsers(r.d, "ritual_habit_log"), 0)],
  ]), [rows]);

  const habits = useMemo(() => {
    const m = sumCountMaps(rows, (d) => d.habits);
    return topEntries(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.count || v.users])))
      .map(([k]) => ({ key: k, label: habitLabel(k), values: [m[k].count, m[k].users] }));
  }, [rows]);

  return (
    <>
      <div className="fa-kpis">
        <Kpi label={today ? "Opened ritual today" : "Opened ritual"} value={cur.opened} change={ch("opened")} prevLabel={prevLabel}
          sub={sumNote || "Opened the Skin Ritual tab (ritual_open users)"} />
        <Kpi label={today ? "Checked in today" : "Checked in"} value={cur.checkin} change={ch("checkin")} prevLabel={prevLabel}
          sub={sumNote || "Crossed off at least one habit"} />
        <Kpi label="Habits crossed off" value={cur.taps} change={ch("taps")} prevLabel={prevLabel} sub="Total ticks, undos subtracted" />
        <Kpi label="New users" value={cur.newUsers} change={ch("newUsers")} prevLabel={prevLabel} sub="First day ever in the ritual" />
        <Kpi label="Total users ever" value={file.totalUsers ?? null} showChange={false}
          sub="Everyone who has ever done anything in the ritual, incl. only starting setup" />
      </div>

      <Section title="Daily users" sub={`${rangeLabel}. “Any ritual activity” includes people who only started the setup quiz, so it runs higher than real tracker use. Users are daily uniques (~0.8% error).`}>
        <DailyLines data={daily} series={[
          { key: "active", label: "Any ritual activity (incl. setup)", color: C1 },
          { key: "opened", label: "Opened ritual", color: C2 },
          { key: "checkin", label: "Checked in", color: C3 },
        ]} />
      </Section>

      <div className="fa-two">
        <Section title="New vs returning" sub="New = first day ever in the ritual. Returning = active that day and not new. No D1/D7 retention: the file has no per-user history.">
          <StackedDaily data={daily} series={[
            { key: "newUsers", label: "New", color: C1 },
            { key: "returning", label: "Returning", color: C2 },
          ]} />
        </Section>

        <Section title="Setup funnel (approx.)" sub="Unique users per day, added up over the range, so people can count on more than one day. Read the % as a rough guide.">
          <Funnel steps={setup} />
        </Section>
      </div>

      <Section title="Engagement" sub="Per day. Days where nobody opened the ritual (or nobody checked in) show a gap, not 0.">
        <div className="fa-kpis" style={{ marginBottom: 4 }}>
          <Kpi label="Check-in rate" value={fmtPct(cur.checkinRate)} change={prev ? pctChange(cur.checkinRate, prev.checkinRate) : null} prevLabel={prevLabel}
            sub="Checked in ÷ opened ritual" />
          <Kpi label="Habits per checked-in user" value={fmtNum(cur.habitsPerCheckin, 1)}
            change={prev ? pctChange(cur.habitsPerCheckin, prev.habitsPerCheckin) : null} prevLabel={prevLabel}
            sub="Habits crossed off ÷ checked in" />
        </div>
        <div className="fa-two">
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#7b6b6b", marginBottom: 4 }}>Check-in rate</div>
            <DailyLines data={daily} height={200} series={[{ key: "checkinRate", label: "Check-in rate", color: C1 }]}
              fmt={(v) => (v == null ? "–" : `${fmtNum(v, 1)}%`)} yFmt={(v) => `${v}%`} />
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#7b6b6b", marginBottom: 4 }}>Habits per checked-in user</div>
            <DailyLines data={daily} height={200} allowDecimals series={[{ key: "habitsPer", label: "Habits per user", color: C1 }]}
              fmt={(v) => fmtNum(v, 1)} />
          </div>
        </div>
      </Section>

      <Section title="Habits" sub={`Times each habit was crossed off and users who crossed it off (daily uniques added up) · ${rangeLabel}`}>
        <HBars items={habits} empty="No habits crossed off in this range."
          series={[{ key: "taps", label: "Times crossed off", short: "ticks", color: C1 }, { key: "users", label: "Users", short: "users", color: C2 }]} />
      </Section>

      <EventsTable rows={rows} filename={`skin-ritual-events_${range.since}_${range.until}.csv`} />
    </>
  );
}
