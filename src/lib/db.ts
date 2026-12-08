// Server-only access to Totl's Supabase database (alerts, daily spend, fare
// history). Uses the secret key from SUPABASE_SECRET_KEY, which must never
// reach the browser: the database refuses the public keys entirely (RLS on,
// no policies), so all access goes through our own API routes.

import "server-only";

const url = () => process.env.SUPABASE_URL?.trim().replace(/\/$/, "");
const key = () => process.env.SUPABASE_SECRET_KEY?.trim();

export const dbConfigured = () => Boolean(url() && key());

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const k = key()!;
  // New-style secret keys (sb_secret_...) go only in the apikey header;
  // older service_role keys are JWTs and go in both.
  return {
    apikey: k,
    ...(k.startsWith("sb_") ? {} : { authorization: `Bearer ${k}` }),
    "content-type": "application/json",
    ...extra,
  };
}

async function request<T>(path: string, init: RequestInit & { headers?: Record<string, string> } = {}): Promise<T> {
  const res = await fetch(`${url()}/rest/v1/${path}`, { ...init, headers: headers(init.headers), cache: "no-store" });
  const text = await res.text();
  if (!res.ok) throw new Error(`Database ${res.status}: ${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : null) as T;
}

/** Rows matching a PostgREST filter, e.g. select("alerts", "owner_id=eq.<id>&order=created_at"). */
export function select<T>(table: string, query: string): Promise<T[]> {
  return request<T[]>(`${table}?${query}`);
}

export function insert<T>(table: string, rows: object | object[], returning = true): Promise<T[]> {
  return request<T[]>(table, { method: "POST", body: JSON.stringify(rows), headers: { prefer: returning ? "return=representation" : "return=minimal" } });
}

export function update<T>(table: string, query: string, patch: object): Promise<T[]> {
  return request<T[]>(`${table}?${query}`, { method: "PATCH", body: JSON.stringify(patch), headers: { prefer: "return=representation" } });
}

export function remove(table: string, query: string): Promise<null> {
  return request<null>(`${table}?${query}`, { method: "DELETE" });
}

export function rpc<T>(fn: string, args: object): Promise<T> {
  return request<T>(`rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });
}

// ---- Daily spend ----

export interface DailyUsage {
  day: string;
  serpapi: number;
  firecrawl: number;
  searches: number;
}

/** Most paid lookups per day before live searches pause (UK day). Set in Vercel to change. */
export const dailyCaps = () => ({
  serpapi: Number(process.env.DAILY_SERPAPI_CAP) || 250,
  firecrawl: Number(process.env.DAILY_FIRECRAWL_CAP) || 600,
});

export async function usageToday(): Promise<DailyUsage | null> {
  if (!dbConfigured()) return null;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
  const rows = await select<DailyUsage>("usage_daily", `day=eq.${day}`);
  return rows[0] ?? { day, serpapi: 0, firecrawl: 0, searches: 0 };
}

export async function addUsage(serpapi: number, firecrawl: number, searches = 1): Promise<void> {
  if (!dbConfigured()) return;
  await rpc("add_usage", { p_serpapi: serpapi, p_firecrawl: firecrawl, p_searches: searches });
}

/** True when today's spend has reached a cap. Errs on the side of allowing searches if the database is unreachable. */
export async function overDailyCap(): Promise<boolean> {
  try {
    const u = await usageToday();
    if (!u) return false;
    const caps = dailyCaps();
    return u.serpapi >= caps.serpapi || u.firecrawl >= caps.firecrawl;
  } catch (err) {
    console.error("usage check failed", err);
    return false;
  }
}
