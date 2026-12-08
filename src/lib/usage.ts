// What each search really costs: paid lookups made (cache hits are free).
// Counted per request so it can be logged and returned with the results.

import { AsyncLocalStorage } from "node:async_hooks";

export interface Usage {
  /** SerpApi searches (Google Flights, Hotels, Explore). Repeats within an hour are free at SerpApi too. */
  serpapi: number;
  /** Firecrawl credits. */
  firecrawl: number;
}

const store = new AsyncLocalStorage<Usage>();

/** Count a paid call against the current request, if there is one. */
export function track(kind: keyof Usage, amount: number): void {
  const u = store.getStore();
  if (u) u[kind] += amount;
}

/** Run a request, returning what its paid calls cost. */
export async function withUsage<T>(fn: () => Promise<T>): Promise<{ result: T; usage: Usage }> {
  const usage: Usage = { serpapi: 0, firecrawl: 0 };
  const result = await store.run(usage, fn);
  return { result, usage };
}
