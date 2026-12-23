export const runtime = "nodejs";

// Instagram posts from Buffer (dhruvi only), shown on the Instagram calendar. Read-only: nothing is stored.
//   GET -> { posts: [{ id, status, text, dueAt, date, format, thumbs }] } | { error }
// Needs BUFFER_API_KEY (Buffer → Settings → API). The Instagram channel is found automatically; set
// BUFFER_ORG_ID / BUFFER_INSTAGRAM_CHANNEL_ID to pin them. Results are cached for 5 minutes per server
// instance to stay well inside Buffer's rate limit.
import { isDhruvi } from "../../../lib/auth";

const ENDPOINT = "https://api.buffer.com";
const TTL = 5 * 60 * 1000;
let cache = null; // { at, data }

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function gql(query, variables) {
  const r = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.BUFFER_API_KEY}` },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
  });
  if (r.status === 401) throw new Error("Buffer rejected the API key (BUFFER_API_KEY)");
  if (r.status === 429) throw new Error("Buffer rate limit reached — try again in a few minutes");
  const body = await r.json().catch(() => null);
  if (!r.ok || body?.errors?.length) throw new Error(body?.errors?.[0]?.message || `Buffer request failed (${r.status})`);
  return body.data;
}

async function instagramChannel() {
  let org = process.env.BUFFER_ORG_ID;
  if (!org) {
    const d = await gql("query { account { organizations { id name } } }");
    org = d?.account?.organizations?.[0]?.id;
    if (!org) throw new Error("No Buffer organization found");
  }
  let channel = process.env.BUFFER_INSTAGRAM_CHANNEL_ID;
  if (!channel) {
    if (!/^[a-f\d]{24}$/i.test(org)) throw new Error("Unexpected Buffer organization id");
    const d = await gql(`query { channels(input: { organizationId: "${org}" }) { id service } }`);
    channel = d?.channels?.find((c) => c.service === "instagram")?.id;
    if (!channel) throw new Error("No Instagram channel connected in Buffer");
  }
  return { org, channel };
}

// "2026-12-29T13:30:00.000Z" -> "2026-12-29" in India time
const istDate = (iso) => new Date(Date.parse(iso) + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

function formatOf(assets) {
  if (assets.some((a) => /^video\//.test(a.mimeType || "") || a.__typename === "VideoAsset")) return "reel";
  return assets.length > 1 ? "carousel" : "static";
}

async function load() {
  const { org, channel } = await instagramChannel();
  // ids are inlined (validated hex) so the query doesn't depend on Buffer's input type names
  if (!/^[a-f\d]{24}$/i.test(org) || !/^[a-f\d]{24}$/i.test(channel)) throw new Error("Unexpected Buffer id");
  const d = await gql(`query {
    posts(first: 100, input: {
      organizationId: "${org}",
      sort: [{ field: dueAt, direction: desc }],
      filter: { status: [scheduled, sending, sent], channelIds: ["${channel}"] }
    }) {
      edges { node { id status text dueAt sentAt assets { __typename thumbnail mimeType } } }
    }
  }`);
  return (d?.posts?.edges || []).map(({ node: p }) => {
    const when = p.sentAt || p.dueAt;
    const assets = p.assets || [];
    return {
      id: p.id, status: p.status, text: p.text || "", dueAt: when, date: when ? istDate(when) : null,
      format: formatOf(assets), thumbs: assets.map((a) => a.thumbnail).filter(Boolean).slice(0, 10),
    };
  }).filter((p) => p.date);
}

export async function GET(req) {
  if (!(await isDhruvi())) return json({ error: "You don't have access to this" }, 403);
  if (!process.env.BUFFER_API_KEY) return json({ posts: [], error: "Buffer isn't connected — add BUFFER_API_KEY" });
  const fresh = new URL(req.url).searchParams.has("fresh");
  try {
    if (!cache || fresh || Date.now() - cache.at > TTL) cache = { at: Date.now(), data: await load() };
    return json({ posts: cache.data });
  } catch (e) {
    console.error("buffer GET failed", e?.message);
    return json({ posts: cache?.data || [], error: e?.message || "Could not load Buffer posts" });
  }
}
