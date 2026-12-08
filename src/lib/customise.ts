// Swapping one part of a trip (the flights or the place to stay) for an
// alternative, without a new search. Works on the cost lines and penalties the
// server tagged as "flight" or "stay".

import type { AirportOption, CostLine, Penalty, StayAlternative, Trip } from "./types";

const sum = (xs: { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);

/** Flags that describe the stay rather than the flights. */
const STAY_FLAG = /^(Free cancellation|Stay further out|No rooms matched|Nothing available that close)/;

function retotal(t: Trip, costs: CostLine[], penalties: Penalty[]): Trip {
  const total = Math.round(sum(costs));
  return { ...t, costs, penalties, total, perPerson: Math.round(total / t.people), smartScore: total + sum(penalties) };
}

/** The current flights' share of the cost (flights, bags, getting to the airports). */
export function flightCost(t: Trip): number {
  return sum(t.costs.filter((c) => c.kind === "flight"));
}

/** The current stay's share of the cost (accommodation and local transport). */
export function stayCost(t: Trip): number {
  return sum(t.costs.filter((c) => c.kind === "stay"));
}

/**
 * A trip's price in three parts: the flights themselves (tickets and bags),
 * costs that could be extra (airport travel, transfers, day tickets: some
 * people have a lift or walk), and the stay.
 */
export function priceParts(t: Trip): { flights: number; extras: number; stay: number } {
  const of = (f: (c: CostLine) => boolean) => Math.round(sum(t.costs.filter(f)));
  return {
    flights: of((c) => c.kind === "flight" && !c.optional),
    extras: of((c) => !!c.optional),
    stay: of((c) => c.kind === "stay" && !c.optional),
  };
}

export function optionCost(o: AirportOption | StayAlternative): number {
  return sum(o.costs);
}

export function swapFlights(t: Trip, o: AirportOption): Trip {
  if (t.legs.length !== 1 || o.leg.flight.id === t.legs[0].flight.id) return t;
  const costs = [...o.costs, ...t.costs.filter((c) => c.kind !== "flight")];
  const penalties = [...o.penalties, ...t.penalties.filter((p) => p.kind !== "flight")];
  return retotal(
    {
      ...t,
      legs: [o.leg],
      flags: [...o.flags, ...t.flags.filter((f) => STAY_FLAG.test(f))],
      // Deals and other-country prices were for the old flights.
      deal: null,
      marketPrices: [],
    },
    costs,
    penalties,
  );
}

/**
 * The same trip as flights only: flights, bags, getting to and from the
 * airports and transfers, with the stay left out. For people who'll sort
 * their own accommodation or just want to compare flights.
 */
export function flightsOnly(t: Trip): Trip {
  return retotal(
    {
      ...t,
      flightsOnly: true,
      stay: { ...t.stay, id: "none", source: "none", name: "No accommodation", total: 0, freeCancellation: null },
      stayEstimated: false,
      stayAlternatives: [],
      flags: t.flags.filter((f) => !STAY_FLAG.test(f)),
      // The usual explanation compares whole-trip totals.
      why: "",
    },
    t.costs.filter((c) => c.kind === "flight"),
    t.penalties.filter((p) => p.kind === "flight"),
  );
}

export function swapStay(t: Trip, a: StayAlternative): Trip {
  if (a.stay.id === t.stay.id) return t;
  const flights = t.costs.filter((c) => c.kind === "flight");
  const rest = t.costs.filter((c) => c.kind !== "flight" && c.kind !== "stay");
  const penalties = [...t.penalties.filter((p) => p.kind !== "stay"), ...a.penalties];
  return retotal(
    {
      ...t,
      stay: a.stay,
      stayEstimated: false,
      flags: [...t.flags.filter((f) => !STAY_FLAG.test(f)), ...(a.stay.freeCancellation ? ["Free cancellation"] : [])],
    },
    [...flights, ...a.costs, ...rest],
    penalties,
  );
}
