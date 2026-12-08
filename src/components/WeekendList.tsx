"use client";

import { destName, destTz, money, time } from "@/lib/client/format";
import { airportName } from "@/lib/client/places";
import { addDays, dayOfWeek } from "@/lib/dates";
import { priceParts } from "@/lib/customise";
import type { Trip } from "@/lib/types";

const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const nice = (d: string) => dayFmt.format(new Date(`${d}T00:00:00Z`));

/** The Sunday of the weekend a trip belongs to (Monday returns count as that weekend). */
function sundayOf(t: Trip): string {
  return dayOfWeek(t.return) === 1 ? addDays(t.return, -1) : t.return;
}

/**
 * The weekend planner's main view: each upcoming weekend with its best trip,
 * in the order they come, so you can see which weekend is the bargain.
 * `trips` arrive already sorted (best value or cheapest) and scoped
 * (whole trip or flights only).
 */
export function WeekendList({ trips, sundays, onOpen }: { trips: Trip[]; sundays: string[]; onOpen: (id: string) => void }) {
  const best = new Map<string, Trip>();
  const count = new Map<string, number>();
  for (const t of trips) {
    const s = sundayOf(t);
    if (!best.has(s)) best.set(s, t);
    count.set(s, (count.get(s) ?? 0) + 1);
  }
  const prices = [...best.values()].map((t) => t.total);
  const cheapest = prices.length ? Math.min(...prices) : 0;
  return (
    <ul className="weekend-list">
      {sundays.map((s) => {
        const t = best.get(s);
        const label = `${nice(addDays(s, -2))} – ${nice(s)}`;
        if (!t) {
          return (
            <li key={s} className="weekend-row weekend-empty">
              <span>
                <b>{label}</b>
                <br />
                <span className="meta">No flights found at the times you chose</span>
              </span>
            </li>
          );
        }
        const f = t.legs[0].flight;
        const others = (count.get(s) ?? 1) - 1;
        return (
          <li key={s}>
            <button type="button" className={`weekend-row${t.total === cheapest ? " weekend-best" : ""}`} onClick={() => onOpen(t.id)}>
              <span>
                <b>{label}</b>
                <br />
                <span>{destName(t.destination)}</span>
                <span className="meta">
                  {" "}
                  · {nice(t.depart).split(" ")[0]} {time(f.outDepart, destTz(f.origin))} from {airportName(f.origin)} → {nice(t.return).split(" ")[0]}{" "}
                  {time(f.retDepart, destTz(t.destination))}
                </span>
                {others > 0 && (
                  <>
                    <br />
                    <span className="meta">
                      {others} other option{others > 1 ? "s" : ""} this weekend
                    </span>
                  </>
                )}
              </span>
              <span className="weekend-price">
                <b className="tabular">{money(priceParts(t).flights)}</b>
                <span className="meta">flights</span>
                {!t.flightsOnly && t.total > priceParts(t).flights && <span className="meta tabular">{money(t.total)} with everything</span>}
                {t.total === cheapest && <span className="tag tag-good">Cheapest</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
