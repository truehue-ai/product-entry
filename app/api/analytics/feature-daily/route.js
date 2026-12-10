export const runtime = "nodejs";

import { canViewFeatureAnalytics } from "../../../lib/auth";
import { FEATURE_URLS } from "../../../lib/featureAnalytics";

// Feature Analytics (view: dhruvi and jagat) — read-only pass-through of the two public daily-summary files the
// backend writes for Skin Ritual and My Makeup Collection (shapes in app/lib/featureAnalytics.js). Fetched from
// CloudFront with a cache-busting ?t=; no S3, no AWS keys, nothing is ever written.
// GET -> { fetchedAt, ritual: { exists, ...file } | { error }, vanity: { exists, ...file } | { error } }
//   exists: false = the file isn't there yet (CloudFront answers 403/404 for a missing S3 object)

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function readFile(url) {
  try {
    const r = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (r.status === 403 || r.status === 404) return { exists: false };
    if (!r.ok) return { error: `CloudFront answered ${r.status}` };
    const data = await r.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) return { error: "The file isn't in the expected format" };
    return { exists: true, ...data, days: data.days && typeof data.days === "object" ? data.days : {} };
  } catch (e) {
    return { error: e?.name === "TimeoutError" ? "CloudFront took too long to answer" : e?.message || "Could not read the file" };
  }
}

export async function GET() {
  try {
    if (!(await canViewFeatureAnalytics())) return json({ error: "You don't have access to Feature Analytics" }, 403);
    const [ritual, vanity] = await Promise.all([readFile(FEATURE_URLS.ritual), readFile(FEATURE_URLS.vanity)]);
    return json({ fetchedAt: new Date().toISOString(), ritual, vanity });
  } catch (e) {
    return json({ error: e?.message || "Failed to load feature analytics" }, 500);
  }
}
