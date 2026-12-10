"use client";

// Feature Analytics (dhruvi and jagat, view only): how many people use Skin Ritual and My Makeup Collection each
// day and what they do in them. Reads the two public daily-summary files through /api/analytics/feature-daily
// (read-only pass-through of CloudFront — nothing is written anywhere). Calculations: app/lib/featureAnalytics.js.
// The backend rewrites each file at most every ~10 min, and only when someone uses the feature, so "updated
// 3 h ago" can simply mean nobody used it since. This page re-reads every 5 min while it's open. Days are India time.

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { readUser } from "../components/currentUser";
import { istDay, rangeFor, firstDay, fmtDay, agoText, fmtIST, RANGES } from "../lib/featureAnalytics";
import { GL, Segmented } from "./ui";
import RitualTab from "./RitualTab";
import CollectionTab from "./CollectionTab";

const REFRESH_MS = 5 * 60 * 1000;
const VIEWERS = ["dhruvi", "jagat"];
const TABS = [["ritual", "Skin Ritual"], ["vanity", "Makeup Collection"]];
const FILE_NAME = { ritual: "ritual_daily.json", vanity: "vanity_daily.json" };
const PREV_LABEL = { today: "yesterday", "7d": "previous 7 days", "30d": "previous 30 days" };

export default function FeatureAnalyticsPage() {
  return (
    <Suspense fallback={null}>
      <FeatureAnalytics />
    </Suspense>
  );
}

function FeatureAnalytics() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [user, setUser] = useState(null);
  const [snap, setSnap] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now()); // ticks so "updated N min ago" stays current

  // tab + range live in the URL so a link opens the same view
  const tab = TABS.some(([k]) => k === sp.get("tab")) ? sp.get("tab") : "ritual";
  const preset = RANGES.some(([k]) => k === sp.get("r")) ? sp.get("r") : "7d";
  const setParam = (k, v) => {
    const q = new URLSearchParams(sp.toString());
    q.set(k, v);
    router.replace(`${pathname}?${q}`, { scroll: false });
  };

  useEffect(() => {
    const u = readUser();
    if (!u) { router.push("/login"); return; }
    if (!VIEWERS.includes(u)) { router.replace("/"); return; }
    setUser(u);
  }, [router]);

  // quiet = background refresh (keeps showing the current numbers while it loads)
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError("");
    try {
      const r = await fetch(`/api/analytics/feature-daily?t=${Date.now()}`, { cache: "no-store" });
      const j = await r.json().catch(() => ({ error: `Server answered ${r.status}` }));
      if (!r.ok || j.error) throw new Error(j.error || `Server answered ${r.status}`);
      setSnap(j);
    } catch (e) {
      setError(e?.message || "Could not load feature analytics");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { if (user) load(); }, [user, load]);
  useEffect(() => {
    if (!user) return;
    const refresh = setInterval(() => { if (document.visibilityState === "visible") load(true); }, REFRESH_MS);
    const tick = setInterval(() => setNow(Date.now()), 30 * 1000);
    return () => { clearInterval(refresh); clearInterval(tick); };
  }, [user, load]);

  const today = istDay(new Date(now));
  const file = snap?.[tab];
  const range = useMemo(() => rangeFor(preset, today, firstDay(file)), [preset, today, file]);
  const rangeLabel = range.days === 1 ? fmtDay(range.since, { weekday: "short", day: "numeric", month: "short" })
    : `${fmtDay(range.since)} – ${fmtDay(range.until)} (${range.days} days)`;

  if (!user) return null;

  return (
    <div style={{ minHeight: "100vh", background: "linear-gradient(135deg, #fff8f7 0%, #fde8e4 40%, #f9d0cc 100%)", fontFamily: "'Inter', sans-serif" }}>
      <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet" />
      <style>{`
        * { font-family: 'Inter', sans-serif !important; box-sizing: border-box; }
        .th-btn-ghost:hover, .th-btn-outline:hover { background: rgba(171,31,16,0.06) !important; }
        .fa-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
        .fa-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
        @media (max-width: 900px) { .fa-two { grid-template-columns: 1fr; } }
        @media (max-width: 640px) { .fa-pad { padding: 16px 12px !important; } .fa-topbar { padding: 12px 12px !important; } }
        table.fa-table { border-collapse: collapse; font-size: 13px; width: 100%; }
        table.fa-table th { position: sticky; top: 0; background: #fdf3f1; font-size: 11px; font-weight: 700; color: #7b6b6b; text-transform: uppercase;
          letter-spacing: 0.04em; padding: 8px 10px; white-space: nowrap; cursor: pointer; user-select: none; }
        table.fa-table td { padding: 7px 10px; border-top: 1px solid rgba(171,31,16,0.07); white-space: nowrap; color: #1a0a09; }
        table.fa-table tbody tr:hover td { background: rgba(171,31,16,0.04); }
      `}</style>

      {/* Top nav */}
      <div className="fa-topbar" style={{
        backdropFilter: "blur(16px)", WebkitBackdropFilter: "blur(16px)", background: "rgba(255,255,255,0.65)",
        borderBottom: "1px solid rgba(255,255,255,0.8)", padding: "14px 28px", display: "flex", alignItems: "center",
        justifyContent: "space-between", flexWrap: "wrap", gap: 12, position: "sticky", top: 0, zIndex: 40, boxShadow: "0 1px 12px rgba(171,31,16,0.06)",
      }}>
        <button className="th-btn-ghost" onClick={() => router.push("/")}
          style={{ background: "none", border: "none", cursor: "pointer", fontSize: 14, fontWeight: 600, color: "#ab1f10", padding: "8px 12px", borderRadius: 9 }}>← Home</button>
        <span style={{ fontSize: 18, fontWeight: 700, color: "#ab1f10", letterSpacing: "-0.3px" }}>Feature Analytics</span>
        <Segmented value={tab} onChange={(v) => setParam("tab", v)} options={TABS} />
      </div>

      <div className="fa-pad" style={{ padding: "24px 28px", maxWidth: 1200, margin: "0 auto", display: "flex", flexDirection: "column", gap: 18 }}>

        {/* Controls + data freshness */}
        <div style={{ ...GL.card, padding: "12px 18px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <Segmented value={preset} onChange={(v) => setParam("r", v)} options={RANGES} />
          <span style={{ fontSize: 13, color: "#1a0a09", flex: "1 1 260px", display: "flex", flexDirection: "column", gap: 2 }}>
            {loading && !snap ? "Loading…" : file?.exists ? (
              <>
                <span><b>Data updated {agoText(file.updatedAt, now) || "(time unknown)"}</b>
                  {file.updatedAt && <span style={{ color: "#7b6b6b" }}> · {fmtIST(file.updatedAt)}</span>}</span>
                <span style={{ fontSize: 11.5, color: "#9b8b88" }}>
                  The file is rewritten at most every ~10 min, and only when someone uses the feature. This page re-reads it every 5 min.
                </span>
              </>
            ) : null}
          </span>
          <button className="th-btn-outline" style={{ ...GL.btnOutline, opacity: loading ? 0.6 : 1 }} disabled={loading} onClick={() => load(true)}>
            {loading && snap ? "Refreshing…" : "↻ Refresh"}
          </button>
        </div>

        {error && (
          <div style={{ ...GL.card, padding: 16, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <span style={{ fontSize: 13, color: "#c0392b", flex: "1 1 260px" }}>
              Couldn&apos;t load the analytics files{snap ? " (showing the last numbers loaded)" : ""}: {error}
            </span>
            <button className="th-btn-outline" style={GL.btnOutline} onClick={() => load()}>Try again</button>
          </div>
        )}

        {snap && file?.error && (
          <div style={{ ...GL.card, padding: 16, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <span style={{ fontSize: 13, color: "#c0392b", flex: "1 1 260px" }}>Couldn&apos;t read {FILE_NAME[tab]}: {file.error}</span>
            <button className="th-btn-outline" style={GL.btnOutline} onClick={() => load()}>Try again</button>
          </div>
        )}

        {snap && file && !file.error && !file.exists && (
          <div style={{ ...GL.card, padding: 16, fontSize: 13, color: "#7b6b6b" }}>
            There&apos;s no {FILE_NAME[tab]} yet. It&apos;s created the first time someone uses the feature.
            <button className="th-btn-outline" style={{ ...GL.btnOutline, marginLeft: 12 }} onClick={() => load()}>Check again</button>
          </div>
        )}

        {file?.exists && (tab === "ritual"
          ? <RitualTab file={file} range={range} rangeLabel={rangeLabel} prevLabel={PREV_LABEL[preset]} />
          : <CollectionTab file={file} range={range} rangeLabel={rangeLabel} prevLabel={PREV_LABEL[preset]} />)}

        {file?.exists && (
          <div style={{ fontSize: 11.5, color: "#9b8b88", lineHeight: 1.5, padding: "0 4px" }}>
            Days are India time. User numbers are unique users per day, counted with HyperLogLog (~0.8% error), so tiny
            mismatches between numbers are normal. Test and internal accounts are already left out. Over several days the
            user numbers are daily counts added up, not unique people. There&apos;s no per-user data, so true retention (D1 / D7) can&apos;t be shown.
          </div>
        )}
      </div>
    </div>
  );
}
