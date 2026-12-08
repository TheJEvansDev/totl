// Alerts in the database, and running checks for them.

import "server-only";
import { insert, select, update } from "../db";
import { easyjetDailyLows, easyjetServes } from "../providers/airlines";
import { priceCalendar } from "../providers/firecrawl";
import { type AlertBest, type AlertInput, bestFor, budgetedFares } from "./check";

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

/**
 * Check a batch of alerts with one shared credit budget, save what's found
 * and record the fares in our own price history. Returns credits spent.
 */
export async function checkAlerts(rows: AlertRow[], creditBudget: number): Promise<{ checked: number; spent: number }> {
  const key = process.env.FIRECRAWL_API_KEY?.trim();
  if (!key || rows.length === 0) return { checked: 0, spent: 0 };
  const { lookup, spent } = budgetedFares(
    {
      serves: easyjetServes,
      easyjet: (from, to) => easyjetDailyLows(key, from, to),
      calendar: (from, to, until) => priceCalendar(key, from, to, until),
    },
    creditBudget,
  );
  let checked = 0;
  const history: object[] = [];
  for (const r of rows) {
    const best = await bestFor(toInput(r), lookup);
    if (!best) continue;
    checked++;
    const previous = r.best_price_pp === null ? undefined : Number(r.best_price_pp);
    await update("alerts", `id=eq.${r.id}`, {
      best: { ...best, ...(previous !== undefined && previous !== best.pricePP ? { previousPricePP: previous } : {}) },
      best_price_pp: best.pricePP,
      last_checked_at: new Date().toISOString(),
    });
    history.push({ origin: best.from, destination: best.to, travel_date: best.depart, price: best.pricePP, source: best.source });
  }
  if (history.length) await insert("fare_history", history, false).catch((err) => console.error("fare history save failed", err));
  return { checked, spent: spent() };
}

export async function activeAlerts(limit = 500): Promise<AlertRow[]> {
  return select<AlertRow>("alerts", `status=eq.active&order=last_checked_at.asc.nullsfirst&limit=${limit}`);
}
