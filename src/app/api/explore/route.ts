import { NextResponse } from "next/server";
import { getAirport } from "@/lib/data/places";
import { EXPLORE_REGIONS, type TripLength, explore, sampleExplore } from "@/lib/explore";
import { createLimiter } from "@/lib/ratelimit";
import { withUsage } from "@/lib/usage";
import { addUsage, overDailyCap } from "@/lib/db";

// Cheapest flights from one airport to places worldwide, for the globe.
//   /api/explore?from=BRS&length=weekend|week|fortnight&month=0..12&region=everywhere|europe|asia|...
// One SerpApi lookup per new combination (cached for an hour).

const limited = createLimiter(10);

export async function GET(req: Request) {
  if (limited(req)) return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429 });
  const url = new URL(req.url);
  const from = (url.searchParams.get("from") ?? "").toUpperCase().slice(0, 3);
  if (!getAirport(from)) return NextResponse.json({ error: "Choose the airport you're flying from." }, { status: 400 });
  const l = url.searchParams.get("length");
  const length: TripLength = l === "week" || l === "fortnight" ? l : "weekend";
  const r = url.searchParams.get("region") ?? "everywhere";
  const region = r in EXPLORE_REGIONS ? r : "everywhere";
  const m = Number(url.searchParams.get("month"));
  const month = Number.isInteger(m) && m >= 0 && m <= 12 ? m : 0;
  const key = process.env.SERPAPI_KEY?.trim();
  if (key && (await overDailyCap())) {
    return NextResponse.json({ error: "Live prices are paused for the rest of today to keep costs in check. Please try again tomorrow." }, { status: 503 });
  }
  try {
    const { result: places, usage } = await withUsage(async () => (key ? explore(key, { from, length, month, region }) : sampleExplore({ from, length, month, region })));
    console.log(JSON.stringify({ event: "explore", from, places: places.length, ...usage }));
    await addUsage(usage.serpapi, usage.firecrawl).catch((err) => console.error("usage save failed", err));
    return NextResponse.json({ sample: !key, places });
  } catch (err) {
    console.error("explore failed", err);
    return NextResponse.json({ error: "Couldn't load prices for the globe right now. Try again in a moment." }, { status: 502 });
  }
}
