// Alerts in the database, and running checks for them.

import "server-only";
import { insert, select, update } from "../db";
import { easyjetDailyLows, easyjetServes } from "../providers/airlines";
import { googleRoundTrip } from "../providers/serpapi";
import { addDays, todayUK } from "../dates";
import { type AlertBest, type AlertInput, bestFor, budgetedSources } from "./check";

export interface AlertRow {
  id: string;
  owner_id: string;
  from_airports: string[];
  return_to: string | null;
  destinations: string[];
  date_from: string;
  date_to: string;
  min_nights: number;
  max_nights: number;
  adults: number;
  children: number;
  max_price_pp: number | null;
  flights_only: boolean;
  status: "active" | "expired" | "paused";
  best: AlertBest | null;
  best_price_pp: number | null;
  last_checked_at: string | null;
  created_at: string;
}

/** What the browser sees: never the owner id. */
export function publicAlert(r: AlertRow) {
  return {
    id: r.id,
    fromAirports: r.from_airports,
    returnTo: r.return_to,
    destinations: r.destinations,
    dateFrom: r.date_from,
    dateTo: r.date_to,
    minNights: r.min_nights,
    maxNights: r.max_nights,
    adults: r.adults,
    children: r.children,
    maxPricePP: r.max_price_pp,
    status: r.status,
    best: r.best,
    lastCheckedAt: r.last_checked_at,
  };
}

export const toInput = (r: AlertRow): AlertInput => ({
  fromAirports: r.from_airports,
  returnTo: r.return_to,
  destinations: r.destinations,
  dateFrom: r.date_from,
  dateTo: r.date_to,
  minNights: r.min_nights,
  maxNights: r.max_nights,
  adults: r.adults,
  children: r.children,
  maxPricePP: r.max_price_pp,
});

export async function createAlert(ownerId: string, a: AlertInput): Promise<AlertRow> {
  const [row] = await insert<AlertRow>("alerts", {
    owner_id: ownerId,
    from_airports: a.fromAirports,
    return_to: a.returnTo,
    destinations: a.destinations,
    date_from: a.dateFrom,
    date_to: a.dateTo,
    min_nights: a.minNights,
    max_nights: a.maxNights,
    adults: a.adults,
    children: a.children,
    max_price_pp: a.maxPricePP,
  });
  return row;
}

/** A previous best stays unless something cheaper turns up, its dates have passed, or it's a week old. */
function keepPrevious(prev: AlertBest | null, next: AlertBest): boolean {
  if (!prev) return false;
  if (next.pricePP < prev.pricePP) return false;
  if (prev.depart < addDays(todayUK(), 1)) return false;
  return Date.now() - Date.parse(prev.checkedAt) < 7 * 86_400_000;
}

/**
 * Check a batch of alerts within shared budgets (Firecrawl credits for
 * easyJet, SerpApi lookups for Google), save what's found and record it in
 * our own price history.
 */
export async function checkAlerts(
  rows: AlertRow[],
  budgets: { credits: number; lookups: number },
  googlePairs = 1,
): Promise<{ checked: number; spent: { credits: number; lookups: number } }> {
  const fcKey = process.env.FIRECRAWL_API_KEY?.trim();
  const serpKey = process.env.SERPAPI_KEY?.trim();
  if ((!fcKey && !serpKey) || rows.length === 0) return { checked: 0, spent: { credits: 0, lookups: 0 } };
  const { fares, roundTrip, spent } = budgetedSources(
    {
      serves: (from, to) => !!fcKey && easyjetServes(from, to),
      easyjet: (from, to) => easyjetDailyLows(fcKey!, from, to),
      ...(serpKey ? { roundTrip: (homes: string[], aways: string[], d: string, r: string) => googleRoundTrip(serpKey, homes, aways, d, r) } : {}),
    },
    budgets,
  );
  let checked = 0;
  const history: object[] = [];
  for (const r of rows) {
    const found = await bestFor(toInput(r), fares, roundTrip, googlePairs);
    const now = new Date().toISOString();
    if (!found) {
      await update("alerts", `id=eq.${r.id}`, { last_checked_at: now });
      continue;
    }
    checked++;
    history.push({ origin: found.from, destination: found.to, travel_date: found.depart, price: found.pricePP, source: found.source });
    if (keepPrevious(r.best, found)) {
      await update("alerts", `id=eq.${r.id}`, { last_checked_at: now });
      continue;
    }
    const previous = r.best?.pricePP;
    await update("alerts", `id=eq.${r.id}`, {
      best: { ...found, ...(previous !== undefined && previous !== found.pricePP ? { previousPricePP: previous } : {}) },
      best_price_pp: found.pricePP,
      last_checked_at: now,
    });
  }
  if (history.length) await insert("fare_history", history, false).catch((err) => console.error("fare history save failed", err));
  return { checked, spent: spent() };
}

export async function activeAlerts(limit = 500): Promise<AlertRow[]> {
  return select<AlertRow>("alerts", `status=eq.active&order=last_checked_at.asc.nullsfirst&limit=${limit}`);
}
