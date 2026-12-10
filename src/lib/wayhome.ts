// "Find my way home": every flight back to your airport from anywhere you
// could reach by train or bus, with the journey to that airport costed in.
// You're in Madrid; a cheap flight home from Málaga plus the train there can
// beat flying from Madrid. Google and Skyscanner search one departure city at
// a time, so they can't show this.

import { airportsNear, areaAirports, costTier, getAirport, getDestination, placeInfo } from "./data/places";
import type { Destination } from "./data/destinations";
import { isValidDate, todayUK } from "./dates";
import type { DirectAirlines } from "./providers/airlines";
import { sameFlightOnce } from "./engine/search";
import type { FlightProvider } from "./providers/types";
import type { OneWayFlight } from "./types";
import { mapLimit } from "./util";

export interface WayHomeQuery {
  /** Where they are now: a city or airport code. */
  from: string;
  /** Home airport, a city ("LON") or an area ("BRS+"). */
  home: string;
  dates: string[];
  /** Furthest they'd travel to an airport by train or bus, in hours. */
  hours: number;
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
  totalPP: number;
  /** Cheaper than flying from where they are, per person (when that's known). */
  savingPP: number | null;
}

export const WAY_HOME_LIMITS = { maxAirports: 21, maxDates: 3, maxHours: 8 };

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseWayHome(raw: unknown): Parsed<WayHomeQuery> {
  const r = (raw ?? {}) as Record<string, unknown>;
  const from = typeof r.from === "string" && placeInfo(r.from) ? r.from.toUpperCase() : "";
  if (!from) return { ok: false, error: "Choose where you are now." };
  const home = typeof r.home === "string" && areaAirports(r.home).length > 0 ? r.home.toUpperCase() : "";
  if (!home) return { ok: false, error: "Choose your home airport." };
  // Flying home today is allowed: they're already away.
  const today = todayUK();
  const dates = [...new Set((Array.isArray(r.dates) ? r.dates : []).filter((d): d is string => isValidDate(d) && d >= today))]
    .sort()
    .slice(0, WAY_HOME_LIMITS.maxDates);
  if (dates.length === 0) return { ok: false, error: "Choose when you'd like to fly home." };
  const hours = Math.min(WAY_HOME_LIMITS.maxHours, Math.max(1, Math.round(Number(r.hours) || 4)));
  const adults = Math.min(9, Math.max(1, Math.round(Number(r.adults) || 1)));
  return { ok: true, value: { from, home, dates, hours, adults } };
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

export async function findWaysHome(
  q: WayHomeQuery,
  providers: { flights: FlightProvider; direct?: DirectAirlines },
): Promise<{ options: WayHomeOption[]; checked: string[] }> {
  const here = placeInfo(q.from)!;
  // A single airport means that airport; "BRS+" or a city code means all of them.
  const homes = (q.home.endsWith("+") || !getAirport(q.home) ? areaAirports(q.home) : [q.home])
    .map((c) => getAirport(c)!)
    .filter(Boolean);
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

  const base = { direction: "back" as const, destinations: origins, adults: q.adults, children: 0 };
  let flights: OneWayFlight[];
  if (providers.flights.searchOneWayDates) {
    const [google, direct] = await Promise.all([
      providers.flights.searchOneWayDates({ ...base, airports: homes, dates: q.dates }),
      providers.direct ? providers.direct.oneWays({ ...base, airports: homes, dates: q.dates }, 8) : Promise.resolve([]),
    ]);
    flights = sameFlightOnce([...direct, ...google]);
  } else {
    const lists = await mapLimit(homes, 3, (airport) =>
      providers.flights.searchOneWay({ ...base, airport, dateFrom: q.dates[0], dateTo: q.dates[q.dates.length - 1] }),
    );
    flights = lists.flat().filter((f) => q.dates.includes(f.date));
  }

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

