// "Find my way home": flights back to your airport from places other than
// where you are. Google and Skyscanner search one departure city at a time,
// so they can't show any of this. Three ways:
// - nearby: every airport you could reach by train, bus or ferry, with that
//   journey costed in (in Madrid, flying home from Málaga can be cheaper).
// - hop: fly somewhere else first, then home from there (in Barcelona, a
//   cheap flight to Prague plus a cheap one home from Prague).
// - everywhere: the cheapest flights home from popular places worldwide.

import { airportsNear, areaAirports, costTier, destinationAirports, getAirport, getDestination, placeInfo, popularDestinations } from "./data/places";
import type { Destination } from "./data/destinations";
import { addDays, daysBetween, isValidDate, todayUK } from "./dates";
import { haversineKm } from "./data/airports";
import type { ExplorePlace } from "./explore";
import type { DirectAirlines } from "./providers/airlines";
import { sameFlightOnce } from "./engine/search";
import type { FlightProvider } from "./providers/types";
import type { OneWayFlight } from "./types";
import { mapLimit } from "./util";

export type WayHomeMode = "nearby" | "hop" | "everywhere";

export interface WayHomeQuery {
  mode: WayHomeMode;
  /** Where they are now: a city or airport code ("" for everywhere). */
  from: string;
  /** Home airport, a city ("LON") or an area ("BRS+"). */
  home: string;
  dates: string[];
  /** Furthest they'd travel to an airport by train or bus, in hours. */
  hours: number;
  /** Hop: nights to spend in the other place before flying home. */
  nights: number[];
  adults: number;
}

export interface WayHomeOption {
  airport: string;
  km: number;
  /** Getting from where they are to this airport. Estimates. */
  overland: { hours: number; farePP: number; ferry: boolean } | null;
  flight: {
    airline: string;
    from: string;
    to: string;
    date: string;
    depart: string;
    arrive: string;
    stops: number;
    pricePP: number;
    bookingUrl: string;
    source: OneWayFlight["source"];
  };
  /** Hop: the flight from where they are to the other place first. */
  hop?: { from: string; to: string; date: string; pricePP: number; airline: string | null; stops: number | null };
  /** Hop: nights in the other place. */
  nights?: number;
  totalPP: number;
  /** Cheaper than flying from where they are, per person (when that's known). */
  savingPP: number | null;
}

export const WAY_HOME_LIMITS = { maxAirports: 21, maxDates: 3, maxHours: 8, hopPlaces: 14, everywherePlaces: 28, everywhereDates: 2 };

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseWayHome(raw: unknown): Parsed<WayHomeQuery> {
  const r = (raw ?? {}) as Record<string, unknown>;
  const mode: WayHomeMode = r.mode === "hop" || r.mode === "everywhere" ? r.mode : "nearby";
  const from = typeof r.from === "string" && placeInfo(r.from) ? r.from.toUpperCase() : "";
  if (!from && mode !== "everywhere") return { ok: false, error: "Choose where you are now." };
  const home = typeof r.home === "string" && areaAirports(r.home).length > 0 ? r.home.toUpperCase() : "";
  if (!home) return { ok: false, error: "Choose your home airport." };
  // Flying home today is allowed: they're already away.
  const today = todayUK();
  const dates = [...new Set((Array.isArray(r.dates) ? r.dates : []).filter((d): d is string => isValidDate(d) && d >= today))]
    .sort()
    .slice(0, mode === "everywhere" ? WAY_HOME_LIMITS.everywhereDates : mode === "hop" ? 1 : WAY_HOME_LIMITS.maxDates);
  if (dates.length === 0) return { ok: false, error: mode === "hop" ? "Choose when you'd fly on." : "Choose when you'd like to fly home." };
  const nights = [...new Set((Array.isArray(r.nights) ? r.nights : [1, 2, 3]).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 3))].sort();
  const hours = Math.min(WAY_HOME_LIMITS.maxHours, Math.max(1, Math.round(Number(r.hours) || 4)));
  const adults = Math.min(9, Math.max(1, Math.round(Number(r.adults) || 1)));
  return { ok: true, value: { mode, from, home, dates, hours, nights: nights.length ? nights : [1, 2, 3], adults } };
}

/**
 * Train or coach between two places (estimates). Long trips are often on
 * fast trains, so speed rises with distance; fares follow the country's costs.
 */
export function overland(km: number, countryCode: string, crossBorder = false, ferry = false): { hours: number; farePP: number; ferry: boolean } {
  // Between countries it's usually a coach (fast cross-border trains are rare), plus time at the border.
  let hours = km < 40 ? 0.75 : crossBorder ? 1.5 + km / 75 : 0.5 + km / (km > 250 ? 130 : 75);
  const perKm = [0, 0.15, 0.11, 0.08, 0.05][costTier(countryCode)];
  let farePP = km < 40 ? [0, 18, 12, 6, 5][costTier(countryCode)] : Math.round(5 + km * perKm);
  // A ferry crossing: time on board and waiting, and a typical foot-passenger fare.
  if (ferry && km >= 40) {
    hours += 2.5;
    farePP += [0, 60, 45, 35, 20][costTier(countryCode)];
  }
  return { hours: Math.round(hours * 4) / 4, farePP, ferry: ferry && km >= 40 };
}

/**
 * Airports on islands (or across the Irish Sea): reached from the mainland by
 * ferry, so a crossing is added to the estimate unless you're already there.
 */
const ACROSS_WATER = new Set(
  (
    "PMI IBZ MAH TFS TFN LPA ACE FUE SPC GMZ VDE FNC PXO PDL TER HOR " +
    "CAG OLB AHO PMO CTA TPS CIY LMP PNL AJA BIA CLY FSC MLA GZM LCA PFO ECN " +
    "HER CHQ RHO KGS CFU ZTH EFL JTR JMK JSI MJT SMI KVA AOK JKH LXS PAS MLO " +
    "KEF RKV FAE JER GCI IOM DUB ORK SNN NOC KIR BFS BHD LDY"
  ).split(" "),
);

/** The furthest airport (straight-line km) worth checking for a number of hours overland. */
const kmForHours = (hours: number) => Math.max(40, (hours - 0.5) * 130);

export interface WayHomeProviders {
  flights: FlightProvider;
  direct?: DirectAirlines;
  /** Cheapest one-way flights from an airport on a date (Google Explore). Needed for "hop". */
  explore?: (from: string, date: string) => Promise<ExplorePlace[]>;
}

type Airport = NonNullable<ReturnType<typeof getAirport>>;

/** A single airport means that airport; "BRS+" or a city code means all of them. */
function homeAirports(home: string): Airport[] {
  return (home.endsWith("+") || !getAirport(home) ? areaAirports(home) : [home]).map((c) => getAirport(c)!).filter(Boolean);
}

/** One-way flights home from any of `origins` on any of `dates`: live (7 airports per lookup) plus easyJet direct. */
async function flightsHome(origins: Destination[], homes: Airport[], dates: string[], q: WayHomeQuery, providers: WayHomeProviders): Promise<OneWayFlight[]> {
  if (origins.length === 0 || homes.length === 0) return [];
  const base = { direction: "back" as const, destinations: origins, adults: q.adults, children: 0 };
  if (providers.flights.searchOneWayDates) {
    const [google, direct] = await Promise.all([
      providers.flights.searchOneWayDates({ ...base, airports: homes, dates }),
      providers.direct ? providers.direct.oneWays({ ...base, airports: homes, dates }, 8) : Promise.resolve([]),
    ]);
    return sameFlightOnce([...direct, ...google]);
  }
  const lists = await mapLimit(homes, 3, (airport) => providers.flights.searchOneWay({ ...base, airport, dateFrom: dates[0], dateTo: dates[dates.length - 1] }));
  return lists.flat().filter((f) => dates.includes(f.date));
}

function flightPart(f: OneWayFlight): WayHomeOption["flight"] {
  return {
    airline: f.airline,
    from: f.liveLeg?.from ?? f.from,
    to: f.liveLeg?.to ?? f.to,
    date: f.date,
    depart: f.depart,
    arrive: f.arrive,
    stops: f.stops,
    pricePP: Math.round(f.price),
    bookingUrl: f.bookingUrl,
    source: f.source,
  };
}

export async function findWaysHome(q: WayHomeQuery, providers: WayHomeProviders): Promise<{ options: WayHomeOption[]; checked: string[] }> {
  if (q.mode === "hop") return hopThenHome(q, providers);
  if (q.mode === "everywhere") return everywhereHome(q, providers);
  return nearbyHome(q, providers);
}

/** Fly somewhere else first, then home from there. */
async function hopThenHome(q: WayHomeQuery, providers: WayHomeProviders): Promise<{ options: WayHomeOption[]; checked: string[] }> {
  const here = placeInfo(q.from)!;
  const hereAirport = getAirport(q.from) ? q.from : destinationAirports(getDestination(q.from)?.code ?? q.from)[0];
  const homes = homeAirports(q.home);
  const homeCodes = new Set(homes.map((a) => a.code));
  const hopDate = q.dates[0];
  if (!providers.explore || !hereAirport) return { options: [], checked: [] };
  // Cheapest places to fly to from here that day, skipping home and here.
  const hereCity = getDestination(hereAirport)?.code;
  const places = (await providers.explore(hereAirport, hopDate))
    // Not home, not here, and not elsewhere in your home country (you'd take a train).
    .filter((p) => !homeCodes.has(p.code) && getDestination(p.code)?.code !== hereCity && (getDestination(p.code)?.countryCode ?? getAirport(p.code)?.countryCode) !== homes[0]?.countryCode)
    .sort((a, b) => a.flightPrice - b.flightPrice)
    .slice(0, WAY_HOME_LIMITS.hopPlaces);
  const byCity = new Map<string, ExplorePlace>();
  const origins: Destination[] = [];
  for (const p of places) {
    const d = getDestination(p.code);
    if (d && !byCity.has(d.code)) {
      byCity.set(d.code, p);
      origins.push(d);
    }
  }
  const homeDates = q.nights.map((n) => addDays(hopDate, n));
  const flights = await flightsHome(origins, homes, homeDates, q, providers);
  const best = new Map<string, WayHomeOption>();
  for (const f of flights) {
    const city = getDestination(f.from)?.code ?? f.from;
    const hop = byCity.get(city);
    if (!hop) continue;
    const totalPP = Math.round(hop.flightPrice + f.price);
    const cur = best.get(city);
    if (cur && cur.totalPP <= totalPP) continue;
    const part = flightPart(f);
    best.set(city, {
      airport: part.from,
      km: Math.round(haversineKm(here, hop)),
      overland: null,
      flight: part,
      hop: { from: hereAirport, to: hop.code, date: hopDate, pricePP: hop.flightPrice, airline: hop.airline, stops: hop.stops },
      nights: daysBetween(hopDate, f.date),
      totalPP,
      savingPP: null,
    });
  }
  return { options: [...best.values()].sort((a, b) => a.totalPP - b.totalPP), checked: places.map((p) => p.code) };
}

/** Cheapest flights home from popular places all over the world, not just nearby. */
async function everywhereHome(q: WayHomeQuery, providers: WayHomeProviders): Promise<{ options: WayHomeOption[]; checked: string[] }> {
  const homes = homeAirports(q.home);
  if (homes.length === 0) return { options: [], checked: [] };
  const homeCodes = new Set(homes.map((a) => a.code));
  // A spread across continents, nearest first within each, so it isn't all Europe.
  const byContinent = new Map<string, Destination[]>();
  for (const d of popularDestinations(homes[0], 20000, 200)) {
    if (destinationAirports(d.code).some((c) => homeCodes.has(c)) || d.countryCode === homes[0].countryCode) continue;
    const c = getAirport(destinationAirports(d.code)[0])?.continent ?? "?";
    byContinent.set(c, [...(byContinent.get(c) ?? []), d]);
  }
  const origins: Destination[] = [];
  const lists = [...byContinent.values()];
  for (let i = 0; origins.length < WAY_HOME_LIMITS.everywherePlaces && lists.some((l) => l.length > i); i++) {
    for (const l of lists) if (l[i] && origins.length < WAY_HOME_LIMITS.everywherePlaces) origins.push(l[i]);
  }
  const flights = await flightsHome(origins, homes, q.dates, q, providers);
  const best = new Map<string, WayHomeOption>();
  for (const f of flights) {
    const part = flightPart(f);
    const cur = best.get(part.from);
    if (cur && cur.totalPP <= part.pricePP) continue;
    const at = getAirport(part.from);
    best.set(part.from, { airport: part.from, km: at ? Math.round(haversineKm(homes[0], at)) : 0, overland: null, flight: part, totalPP: part.pricePP, savingPP: null });
  }
  return { options: [...best.values()].sort((a, b) => a.totalPP - b.totalPP), checked: origins.map((d) => destinationAirports(d.code)[0]) };
}

/** Every airport they could reach overland, with that journey costed in. */
async function nearbyHome(q: WayHomeQuery, providers: WayHomeProviders): Promise<{ options: WayHomeOption[]; checked: string[] }> {
  const here = placeInfo(q.from)!;
  const homes = homeAirports(q.home);
  const homeCodes = new Set(homes.map((a) => a.code));
  const hereContinent = (getAirport(q.from) ?? airportsNear(here, 80)[0]?.airport)?.continent;
  // Islands, and other continents (Spain to Morocco), are a ferry away.
  const needsFerry = (a: { code: string; continent: string }) => ACROSS_WATER.has(a.code) || (!!hereContinent && a.continent !== hereContinent);
  // Airports they could get to in time: biggest first, so the most flights are covered.
  const reachable = airportsNear(here, kmForHours(q.hours))
    .filter(({ airport, km }) => !homeCodes.has(airport.code) && overland(km, airport.countryCode, airport.countryCode !== here.countryCode, needsFerry(airport)).hours <= q.hours)
    .sort((a, b) => (b.airport.size ?? 2) - (a.airport.size ?? 2) || a.km - b.km)
    .slice(0, WAY_HOME_LIMITS.maxAirports);
  const kmOf = new Map(reachable.map((r) => [r.airport.code, r.km]));
  // Flight searches work on destinations; for flights home, these are the departure points.
  const origins: Destination[] = [];
  for (const { airport } of reachable) {
    const d = getDestination(airport.code);
    if (d && !origins.some((o) => o.code === d.code)) origins.push(d);
  }
  if (origins.length === 0 || homes.length === 0) return { options: [], checked: [] };
  const flights = await flightsHome(origins, homes, q.dates, q, providers);

  // The cheapest flight home from each airport, with the trip there added.
  const best = new Map<string, WayHomeOption>();
  for (const f of flights) {
    const from = f.liveLeg?.from ?? f.from;
    const km = kmOf.get(from);
    if (km === undefined) continue;
    const fromAirport = getAirport(from);
    const fromCountry = fromAirport?.countryCode ?? here.countryCode;
    const ground = overland(km, fromCountry, fromCountry !== here.countryCode, fromAirport ? needsFerry(fromAirport) : false);
    const totalPP = Math.round(f.price + ground.farePP);
    const cur = best.get(from);
    if (cur && cur.totalPP <= totalPP) continue;
    best.set(from, {
      airport: from,
      km,
      overland: km < 40 ? null : ground,
      flight: {
        airline: f.airline,
        from,
        to: f.liveLeg?.to ?? f.to,
        date: f.date,
        depart: f.depart,
        arrive: f.arrive,
        stops: f.stops,
        pricePP: Math.round(f.price),
        bookingUrl: f.bookingUrl,
        source: f.source,
      },
      totalPP,
      savingPP: null,
    });
  }
  const options = [...best.values()].sort((a, b) => a.totalPP - b.totalPP);
  // Compared with flying from where they are (any airport within 40 km).
  const local = options.filter((o) => o.km < 40);
  const localBest = local.length ? Math.min(...local.map((o) => o.totalPP)) : null;
  for (const o of options) o.savingPP = localBest !== null && o.km >= 40 ? localBest - o.totalPP : null;
  return { options, checked: reachable.map((r) => r.airport.code) };
}

