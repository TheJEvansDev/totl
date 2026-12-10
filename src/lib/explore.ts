// "Explore the globe": the cheapest flights from one airport to places all
// over the world, with the dates they're cheapest. One Google Travel Explore
// lookup (SerpApi) covers every place. These are Google's latest prices for
// browsing; tapping a place runs a live total-cost search for those dates.
//
// Docs: https://serpapi.com/google-travel-explore-api

import { destinationAirports, getAirport, getDestination, popularDestinations } from "./data/places";
import { addDays, todayUK } from "./dates";
import { SharedCache } from "./util";
import { track } from "./usage";

export interface ExplorePlace {
  /** Airport code to search (resolves to the city in the engine). */
  code: string;
  name: string;
  country: string;
  lat: number;
  lon: number;
  thumbnail: string | null;
  depart: string;
  return: string;
  /** Return flights per person, GBP, as Google last saw them. */
  flightPrice: number;
  airline: string | null;
  stops: number | null;
  flightMins: number | null;
}

export type TripLength = "weekend" | "week" | "fortnight";

/** World regions for the globe, as Google's place ids. "everywhere" is Google's own mix plus the long-haul regions. */
export const EXPLORE_REGIONS: Record<string, { name: string; id: string | null }> = {
  everywhere: { name: "Everywhere", id: null },
  europe: { name: "Europe", id: "/m/02j9z" },
  asia: { name: "Asia", id: "/m/0j0k" },
  "north-america": { name: "North America", id: "/m/059g4" },
  "south-america": { name: "South America", id: "/m/06n3y" },
  africa: { name: "Africa", id: "/m/0dg3n1" },
  oceania: { name: "Oceania", id: "/m/05nrg" },
};

export interface ExploreQuery {
  from: string;
  length: TripLength;
  /** 1-12, or 0 for any time in the next 6 months. */
  month: number;
  /** A key of EXPLORE_REGIONS; default "everywhere". */
  region?: string;
}

interface GteDestination {
  name?: string;
  country?: string;
  gps_coordinates?: { latitude?: number; longitude?: number };
  thumbnail?: string;
  destination_airport?: { code?: string };
  start_date?: string;
  end_date?: string;
  flight_price?: number;
  flight_duration?: number;
  number_of_stops?: number;
  airline?: string;
}

const cache = new SharedCache<ExplorePlace[]>("explore", 60 * 60_000);

export function toPlace(d: GteDestination): ExplorePlace | null {
  const lat = d.gps_coordinates?.latitude;
  const lon = d.gps_coordinates?.longitude;
  const code = d.destination_airport?.code;
  if (!d.name || !code || lat === undefined || lon === undefined || !d.flight_price || !d.start_date) return null;
  return {
    code,
    name: d.name,
    country: d.country ?? "",
    lat,
    lon,
    thumbnail: d.thumbnail ?? null,
    depart: d.start_date,
    // One-way searches have no return date.
    return: d.end_date ?? d.start_date,
    flightPrice: Math.round(d.flight_price),
    airline: d.airline ?? null,
    stops: d.number_of_stops ?? null,
    flightMins: d.flight_duration ?? null,
  };
}

function exploreRaw(key: string, params: Record<string, string>): Promise<ExplorePlace[]> {
  const all = { engine: "google_travel_explore", currency: "GBP", gl: "uk", hl: "en", ...params };
  return cache.get(JSON.stringify(all), async () => {
    const url = new URL("https://serpapi.com/search.json");
    for (const [k, v] of Object.entries(all)) url.searchParams.set(k, v);
    url.searchParams.set("api_key", key);
    const res = await fetch(url, { cache: "no-store" });
    const body = (await res.json().catch(() => ({}))) as { destinations?: GteDestination[]; error?: string };
    if (res.ok) track("serpapi", 1);
    if (body.error && /hasn't returned any results|no results/i.test(body.error)) return [];
    if (!res.ok || body.error) throw new Error(`SerpApi explore ${res.status}: ${body.error ?? "request failed"}`);
    return (body.destinations ?? []).map(toPlace).filter((p): p is ExplorePlace => p !== null);
  });
}

/**
 * Cheapest places from an airport. "Everywhere" mixes Google's own picks
 * (mostly short-haul) with Asia and North America, so long-haul shows up too.
 */
export async function explore(key: string, q: ExploreQuery): Promise<ExplorePlace[]> {
  const base = { departure_id: q.from, travel_duration: q.length === "weekend" ? "1" : q.length === "week" ? "2" : "3", month: String(q.month) };
  const region = EXPLORE_REGIONS[q.region ?? "everywhere"] ?? EXPLORE_REGIONS.everywhere;
  if (region.id) return exploreRaw(key, { ...base, arrival_area_id: region.id });
  const lists = await Promise.all([
    exploreRaw(key, base),
    exploreRaw(key, { ...base, arrival_area_id: EXPLORE_REGIONS.asia.id! }).catch(() => []),
    exploreRaw(key, { ...base, arrival_area_id: EXPLORE_REGIONS["north-america"].id! }).catch(() => []),
  ]);
  const seen = new Set<string>();
  return lists.flat().filter((p) => !seen.has(p.code) && (seen.add(p.code), true));
}

/** Cheapest one-way flights from an airport on one date, anywhere. One lookup. */
export function exploreOneWay(key: string, from: string, date: string): Promise<ExplorePlace[]> {
  return exploreRaw(key, { departure_id: from, type: "2", outbound_date: date });
}

/** Made-up places and prices for trying the globe without a key. Labelled as sample. */
export function sampleExplore(q: ExploreQuery): ExplorePlace[] {
  const home = getAirport(q.from);
  if (!home) return [];
  const nights = q.length === "weekend" ? 2 : q.length === "week" ? 7 : 14;
  const continent: Record<string, string> = { europe: "EU", asia: "AS", "north-america": "NA", "south-america": "SA", africa: "AF", oceania: "OC" };
  const want = continent[q.region ?? "everywhere"];
  const places = popularDestinations(home, 20000, 200).filter((d) => !want || getAirport(destinationAirports(d.code)[0])?.continent === want);
  // Short-haul first, but always some long-haul so the globe isn't just Europe.
  const mixed = [...places.slice(0, 28), ...places.slice(28).filter((_, i) => i % 3 === 0)].slice(0, 45);
  return mixed.map((d, i) => {
    const seed = [...d.code].reduce((s, c) => s * 31 + c.charCodeAt(0), 7);
    const depart = addDays(todayUK(), 14 + (seed % 60));
    const dest = getDestination(d.code)!;
    return {
      code: d.code,
      name: dest.name,
      country: dest.country,
      lat: dest.lat,
      lon: dest.lon,
      thumbnail: null,
      depart,
      return: addDays(depart, nights),
      flightPrice: 30 + ((seed >>> 3) % 250) + i * 3,
      airline: null,
      stops: seed % 3 === 0 ? 1 : 0,
      flightMins: null,
    };
  });
}
