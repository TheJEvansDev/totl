// Checking price alerts cheaply. Routes, not people: each route or search is
// fetched once per run and shared by everyone watching it, within budgets.
// - easyJet's own fares where easyJet flies: exact, 1 credit for a year of dates.
// - Google Flights round trips for everything else: one lookup covers every
//   place in the alert for one pair of dates, working through different date
//   pairs each day. The cheapest ever found is kept until a cheaper one appears.

import { areaDestinations, destinationAirports, getAirport, getDestination, isArea } from "../data/places";
import { addDays, daysBetween, isValidDate, todayUK } from "../dates";

export interface AlertInput {
  fromAirports: string[];
  returnTo: string | null;
  destinations: string[];
  dateFrom: string;
  dateTo: string;
  minNights: number;
  maxNights: number;
  adults: number;
  children: number;
  maxPricePP: number | null;
}

/** The best trip an alert check found. Prices are per person, flights only. */
export interface AlertBest {
  destination: string;
  from: string;
  to: string;
  back: string;
  depart: string;
  return: string;
  nights: number;
  pricePP: number;
  /** "easyjet": easyJet's own fares. "google": Google Flights round-trip price. */
  source: "easyjet" | "google";
  checkedAt: string;
  previousPricePP?: number;
}

/** easyJet's lowest fare per date for one route (one way), or null if it doesn't fly it or the budget's used. */
export type FareLookup = (from: string, to: string) => Promise<Map<string, number> | null>;

/** Cheapest round trip from any of `homes` to any of `aways` for one pair of dates, or null. */
export type RoundTripLookup = (homes: string[], aways: string[], depart: string, ret: string) => Promise<{ pricePP: number; from: string; to: string } | null>;

export const LIMITS = {
  maxAlertsPerOwner: 3,
  maxFromAirports: 3,
  maxPlaces: 3,
  /** Places checked per country or region in an alert. */
  placesPerArea: 4,
  maxWindowDays: 60,
};

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Checks an alert someone is creating. Everything is bounded so one alert can't cost much. */
export function parseAlert(raw: unknown): Parsed<AlertInput> {
  const r = (raw ?? {}) as Record<string, unknown>;
  const codes = (v: unknown, max: number) =>
    (Array.isArray(v) ? v : []).map((c) => String(c).trim()).filter((c) => /^[A-Za-z]{3}$/.test(c) || isArea(c)).slice(0, max);
  const fromAirports = codes(r.fromAirports, LIMITS.maxFromAirports).map((c) => c.toUpperCase()).filter((c) => getAirport(c));
  if (fromAirports.length === 0) return { ok: false, error: "Choose the airport you'd fly from." };
  const destinations = codes(r.destinations, LIMITS.maxPlaces).filter((c) => isArea(c) || getDestination(c));
  if (destinations.length === 0) return { ok: false, error: "Choose up to 3 places to watch." };
  const returnTo = typeof r.returnTo === "string" && getAirport(r.returnTo) ? r.returnTo.toUpperCase() : null;
  const { dateFrom, dateTo } = r as { dateFrom?: unknown; dateTo?: unknown };
  if (!isValidDate(dateFrom) || !isValidDate(dateTo)) return { ok: false, error: "Choose the dates you're off." };
  const tomorrow = addDays(todayUK(), 1);
  if (dateTo < tomorrow) return { ok: false, error: "Those dates have already passed." };
  const from = dateFrom < tomorrow ? tomorrow : dateFrom;
  if (dateTo < from) return { ok: false, error: "Your last day off is before your first." };
  if (daysBetween(from, dateTo) > LIMITS.maxWindowDays) return { ok: false, error: `Alerts can cover up to ${LIMITS.maxWindowDays} days.` };
  const int = (v: unknown, min: number, max: number, dflt: number) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
  };
  const span = Math.max(1, daysBetween(from, dateTo));
  const minNights = int(r.minNights, 1, Math.min(21, span), Math.min(2, span));
  const maxNights = int(r.maxNights, minNights, Math.min(21, span), Math.min(Math.max(minNights, 4), span));
  const budget = Number(r.maxPricePP);
  return {
    ok: true,
    value: {
      fromAirports,
      returnTo,
      destinations,
      dateFrom: from,
      dateTo,
      minNights,
      maxNights,
      adults: int(r.adults, 1, 9, 1),
      children: int(r.children, 0, 8, 0),
      maxPricePP: Number.isFinite(budget) && budget > 0 ? Math.min(50000, Math.round(budget)) : null,
    },
  };
}

/** The airports an alert watches: each chosen place's main airport, countries expanded to their top few. */
export function watchedAirports(a: AlertInput): { code: string; destination: string }[] {
  const home = getAirport(a.fromAirports[0]);
  const out = new Map<string, string>();
  for (const c of a.destinations) {
    const dests = isArea(c) ? areaDestinations(c, home, LIMITS.placesPerArea) : [getDestination(c)].filter((d) => !!d);
    for (const d of dests) out.set(destinationAirports(d!.code)[0], d!.code);
  }
  return [...out].map(([code, destination]) => ({ code, destination }));
}

/** The cheapest dates in an alert's window, from per-date fares each way. */
export function cheapestPair(out: Map<string, number>, back: Map<string, number>, a: AlertInput): { depart: string; ret: string; price: number } | null {
  let best: { depart: string; ret: string; price: number } | null = null;
  for (let d = a.dateFrom; d <= a.dateTo; d = addDays(d, 1)) {
    const o = out.get(d);
    if (o === undefined) continue;
    for (let n = a.minNights; n <= a.maxNights; n++) {
      const r = addDays(d, n);
      if (r > a.dateTo) break;
      const b = back.get(r);
      if (b !== undefined && (!best || o + b < best.price)) best = { depart: d, ret: r, price: o + b };
    }
  }
  return best;
}

/** Every (depart, return) pair in an alert's window. */
export function datePairs(a: AlertInput): [string, string][] {
  const out: [string, string][] = [];
  for (let d = a.dateFrom; d <= a.dateTo; d = addDays(d, 1)) {
    for (let n = a.minNights; n <= a.maxNights; n++) {
      const r = addDays(d, n);
      if (r > a.dateTo) break;
      out.push([d, r]);
    }
  }
  return out;
}

/** Which date pairs to check on Google today: different ones each day, spread across the window. */
export function pairsForToday(a: AlertInput, count: number, day = todayUK()): [string, string][] {
  const all = datePairs(a);
  if (all.length === 0) return [];
  const start = Math.abs(daysBetween("2026-01-01", day)) % all.length;
  const out: [string, string][] = [];
  for (let i = 0; i < Math.min(count, all.length); i++) out.push(all[(start + Math.floor((i * all.length) / count)) % all.length]);
  return out;
}

/** The best trip for one alert this run, using whatever the budgets allow. */
export async function bestFor(a: AlertInput, fares: FareLookup, roundTrip: RoundTripLookup | null, googlePairs = 1): Promise<AlertBest | null> {
  let best: AlertBest | null = null;
  const watched = watchedAirports(a);
  const consider = (b: Omit<AlertBest, "checkedAt" | "nights">) => {
    if (best && b.pricePP >= best.pricePP) return;
    best = { ...b, nights: daysBetween(b.depart, b.return), checkedAt: new Date().toISOString() };
  };
  // easyJet: every date in the window, exact.
  for (const home of a.fromAirports) {
    const back = a.returnTo ?? home;
    for (const w of watched) {
      const [o, b] = await Promise.all([fares(home, w.code), fares(w.code, back)]);
      if (!o || !b) continue;
      const pair = cheapestPair(o, b, a);
      if (pair) consider({ destination: w.destination, from: home, to: w.code, back, depart: pair.depart, return: pair.ret, pricePP: Math.round(pair.price), source: "easyjet" });
    }
  }
  // Google: every airline, all the alert's places in one lookup, a different date pair each day.
  if (roundTrip && watched.length > 0) {
    for (const [depart, ret] of pairsForToday(a, googlePairs)) {
      const r = await roundTrip(a.fromAirports, watched.map((w) => w.code).slice(0, 7), depart, ret);
      if (!r) continue;
      const dest = watched.find((w) => w.code === r.to)?.destination ?? getDestination(r.to)?.code ?? r.to;
      consider({ destination: dest, from: r.from, to: r.to, back: a.returnTo ?? r.from, depart, return: ret, pricePP: Math.round(r.pricePP), source: "google" });
    }
  }
  return best;
}

/**
 * The run's lookups, each made once and shared by every alert, within a
 * Firecrawl credit budget (easyJet, 1 each) and a SerpApi budget (Google).
 */
export function budgetedSources(
  sources: {
    easyjet: (from: string, to: string) => Promise<Map<string, number>>;
    serves: (from: string, to: string) => boolean;
    roundTrip?: RoundTripLookup;
  },
  budgets: { credits: number; lookups: number },
): { fares: FareLookup; roundTrip: RoundTripLookup | null; spent: () => { credits: number; lookups: number } } {
  const memo = new Map<string, Promise<unknown>>();
  let credits = 0;
  let lookups = 0;
  const once = <T,>(key: string, cost: () => boolean, run: () => Promise<T | null>): Promise<T | null> => {
    const hit = memo.get(key) as Promise<T | null> | undefined;
    if (hit) return hit;
    if (!cost()) return Promise.resolve(null);
    const p = run().catch((err) => {
      console.error("alert lookup failed", key, err);
      return null;
    });
    memo.set(key, p);
    return p;
  };
  const fares: FareLookup = (from, to) => {
    if (!sources.serves(from, to)) return Promise.resolve(null);
    return once(`ej:${from}>${to}`, () => (credits + 1 <= budgets.credits ? ((credits += 1), true) : false), async () => {
      const lows = await sources.easyjet(from, to);
      return lows.size > 0 ? lows : null;
    });
  };
  const roundTrip: RoundTripLookup | null = sources.roundTrip
    ? (homes, aways, depart, ret) =>
        once(`gf:${homes.join(",")}>${aways.join(",")}|${depart}|${ret}`, () => (lookups + 1 <= budgets.lookups ? ((lookups += 1), true) : false), () =>
          sources.roundTrip!(homes, aways, depart, ret),
        )
    : null;
  return { fares, roundTrip, spent: () => ({ credits, lookups }) };
}
