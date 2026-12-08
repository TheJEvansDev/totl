// Checking price alerts cheaply. The trick is to check routes, not people:
// every alert's routes are gathered, each route is fetched once (shared by
// everyone watching it), and the run stops adding new routes once it hits
// its credit budget. easyJet's own fares are used where easyJet flies (exact,
// 1 credit for a year of dates); otherwise Skyscanner's price calendar
// (indicative, 5 credits for a year).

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
  /** "easyjet": easyJet's own fares. "calendar": indicative, confirmed when they search. */
  source: "easyjet" | "calendar";
  checkedAt: string;
  previousPricePP?: number;
}

export interface Fares {
  lows: Map<string, number>;
  source: "easyjet" | "calendar";
}

/** Fares for one route (airport to airport, one way), or null if over budget or unavailable. */
export type FareLookup = (from: string, to: string, until: string) => Promise<Fares | null>;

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

/** The best trip for one alert, using whatever fares the lookup can afford. */
export async function bestFor(a: AlertInput, fares: FareLookup): Promise<AlertBest | null> {
  let best: AlertBest | null = null;
  for (const home of a.fromAirports) {
    const back = a.returnTo ?? home;
    for (const w of watchedAirports(a)) {
      const [o, b] = await Promise.all([fares(home, w.code, a.dateTo), fares(w.code, back, a.dateTo)]);
      if (!o || !b) continue;
      const pair = cheapestPair(o.lows, b.lows, a);
      if (!pair || (best && pair.price >= best.pricePP)) continue;
      best = {
        destination: w.destination,
        from: home,
        to: w.code,
        back,
        depart: pair.depart,
        return: pair.ret,
        nights: daysBetween(pair.depart, pair.ret),
        pricePP: Math.round(pair.price),
        // Exact only if both ways came from the airline itself.
        source: o.source === "easyjet" && b.source === "easyjet" ? "easyjet" : "calendar",
        checkedAt: new Date().toISOString(),
      };
    }
  }
  return best;
}

/**
 * One fare lookup per route per run, within a credit budget. Routes easyJet
 * flies use easyJet's own fares (1 credit); others the price calendar (5).
 */
export function budgetedFares(
  sources: {
    easyjet: (from: string, to: string) => Promise<Map<string, number>>;
    serves: (from: string, to: string) => boolean;
    calendar: (from: string, to: string, until: string) => Promise<Map<string, number>>;
  },
  creditBudget: number,
): { lookup: FareLookup; spent: () => number } {
  const memo = new Map<string, Promise<Fares | null>>();
  let spent = 0;
  const lookup: FareLookup = (from, to, until) => {
    const key = `${from}>${to}`;
    const hit = memo.get(key);
    if (hit) return hit;
    const useEasyjet = sources.serves(from, to);
    const cost = useEasyjet ? 1 : 5;
    if (spent + cost > creditBudget) return Promise.resolve(null);
    spent += cost;
    const p = (async (): Promise<Fares | null> => {
      try {
        if (useEasyjet) {
          const lows = await sources.easyjet(from, to);
          if (lows.size > 0) return { lows, source: "easyjet" };
          // easyJet doesn't fly it after all: fall back to the calendar if there's budget.
          if (spent + 5 > creditBudget) return null;
          spent += 5;
        }
        return { lows: await sources.calendar(from, to, until), source: "calendar" };
      } catch (err) {
        console.error("alert fares failed", from, to, err);
        return null;
      }
    })();
    memo.set(key, p);
    return p;
  };
  return { lookup, spent: () => spent };
}
