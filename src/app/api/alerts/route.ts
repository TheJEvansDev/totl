import { NextResponse } from "next/server";
import { LIMITS, parseAlert } from "@/lib/alerts/check";
import { KEY_HEADER, newOwner, ownerFor } from "@/lib/alerts/keys";
import { type AlertRow, checkAlerts, createAlert, publicAlert } from "@/lib/alerts/store";
import { addUsage, dbConfigured, overDailyCap, remove, select } from "@/lib/db";
import { createLimiter } from "@/lib/ratelimit";
import { withUsage } from "@/lib/usage";

// Price alerts ("I'm off these dates, watch these places").
//   GET     list your alerts          (header x-alert-key)
//   POST    create one                (header x-alert-key, or none for a new key)
//   DELETE  ?id=...  remove one       (header x-alert-key)
// The key is a long random secret held in the browser; the database only
// keeps its fingerprint. Owner ids never leave the server.

export const maxDuration = 60;

const limited = createLimiter(20);
const noStore = { "cache-control": "no-store" };
const unavailable = () => NextResponse.json({ error: "Alerts aren't switched on yet." }, { status: 503, headers: noStore });

/** Most active alerts across everyone, to keep the daily check affordable. Set in Vercel to change. */
const totalCap = () => Number(process.env.ALERTS_MAX_ACTIVE) || 300;

export async function GET(req: Request) {
  if (limited(req)) return NextResponse.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  if (!dbConfigured()) return unavailable();
  const owner = await ownerFor(req.headers.get(KEY_HEADER));
  if (!owner) return NextResponse.json({ alerts: [] }, { headers: noStore });
  const rows = await select<AlertRow>("alerts", `owner_id=eq.${owner.id}&order=created_at.desc`);
  return NextResponse.json({ alerts: rows.map(publicAlert) }, { headers: noStore });
}

export async function POST(req: Request) {
  if (limited(req)) return NextResponse.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  if (!dbConfigured()) return unavailable();
  const body = await req.json().catch(() => null);
  const parsed = parseAlert(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  let key = req.headers.get(KEY_HEADER);
  let owner = await ownerFor(key);
  if (owner) {
    const mine = await select<{ id: string }>("alerts", `owner_id=eq.${owner.id}&status=eq.active&select=id`);
    if (mine.length >= LIMITS.maxAlertsPerOwner) {
      return NextResponse.json({ error: `You can have up to ${LIMITS.maxAlertsPerOwner} alerts at once. Remove one to add another.` }, { status: 400 });
    }
  }
  const active = await select<{ id: string }>("alerts", `status=eq.active&select=id&limit=${totalCap()}`);
  if (active.length >= totalCap()) return NextResponse.json({ error: "Alerts are full for now while we're testing. Please try again later." }, { status: 503 });
  if (!owner) ({ owner, key } = await newOwner());

  const row = await createAlert(owner.id, parsed.value);
  // A first check straight away, so there's a price to see, unless today's budget is used up.
  let checked = row;
  if (!(await overDailyCap())) {
    // easyJet where it flies, plus two Google date pairs so every alert gets a price.
    const { usage } = await withUsage(() => checkAlerts([row], { credits: 10, lookups: 2 }, 2));
    await addUsage(usage.serpapi, usage.firecrawl, 0).catch(() => {});
    checked = (await select<AlertRow>("alerts", `id=eq.${row.id}`))[0] ?? row;
  }
  return NextResponse.json({ alert: publicAlert(checked), key }, { headers: noStore });
}

export async function DELETE(req: Request) {
  if (limited(req)) return NextResponse.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  if (!dbConfigured()) return unavailable();
  const owner = await ownerFor(req.headers.get(KEY_HEADER));
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!owner || !/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  // Only ever deletes an alert that belongs to this key.
  await remove("alerts", `id=eq.${id}&owner_id=eq.${owner.id}`);
  return NextResponse.json({ ok: true }, { headers: noStore });
}
