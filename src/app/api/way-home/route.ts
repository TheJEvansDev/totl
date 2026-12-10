import { NextResponse } from "next/server";
import { addUsage, overDailyCap } from "@/lib/db";
import { getProviders } from "@/lib/providers";
import { createLimiter } from "@/lib/ratelimit";
import { withUsage } from "@/lib/usage";
import { findWaysHome, parseWayHome } from "@/lib/wayhome";
import { placeInfo } from "@/lib/data/places";
import { exploreOneWay, sampleExplore } from "@/lib/explore";

// "Find my way home": flights back to your airport from other places.
// POST { mode: "nearby" | "hop" | "everywhere", from, home, dates, hours, nights, adults }.

export const maxDuration = 60;

const limited = createLimiter(10);

export async function POST(req: Request) {
  if (limited(req)) return NextResponse.json({ error: "Too many searches in a minute. Give it a moment and try again." }, { status: 429 });
  const parsed = parseWayHome(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const providers = getProviders();
  if (!providers.flights.sample && (await overDailyCap())) {
    return NextResponse.json({ error: "Live prices are paused for the rest of today to keep costs in check. Please try again tomorrow." }, { status: 503 });
  }
  try {
    const serpKey = process.env.SERPAPI_KEY?.trim();
    // "Fly somewhere else first" starts from Google's cheapest one-way flights from here (one lookup).
    const explore = serpKey
      ? (from: string, date: string) => exploreOneWay(serpKey, from, date)
      : async (from: string, date: string) => sampleExplore({ from, length: "weekend", month: 0 }).map((p) => ({ ...p, depart: date, return: date }));
    const { result, usage } = await withUsage(() => findWaysHome(parsed.value, { ...providers, explore }));
    console.log(JSON.stringify({ event: "way-home", from: parsed.value.from, home: parsed.value.home, options: result.options.length, ...usage }));
    await addUsage(usage.serpapi, usage.firecrawl).catch((err) => console.error("usage save failed", err));
    // Names for every airport shown, so the browser needn't look them up.
    const codes = new Set([parsed.value.from, ...result.checked, ...result.options.flatMap((o) => [o.flight.to, o.flight.from, o.hop?.to ?? ""])].filter(Boolean));
    const places = Object.fromEntries([...codes].map((c) => [c, placeInfo(c)]).filter(([, p]) => p));
    return NextResponse.json({ ...result, places, sample: providers.flights.sample });
  } catch (err) {
    console.error("way home failed", err);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
