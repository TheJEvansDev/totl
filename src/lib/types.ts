// Shared types for the search request, provider results and trips.

/** "small": under-seat bag only. "cabin": a wheelie bag in the overhead lockers. */
export type BagOption = "small" | "cabin" | "checked";
/** "none": staying with friends or family, or accommodation already booked. */
export type StayType = "hotel" | "apartment" | "any" | "none";
export type SortMode = "smart" | "cheapest" | "deals";

/**
 * A set of people travelling together from the same place.
 * Phase 1 uses one group. Group trip mode (Phase 3) adds more groups
 * from different origins, which the engine already handles.
 */
export interface TravellerGroup {
  id: string;
  homeAirport: string; // IATA airport code, e.g. "MAN"
  extraAirports: string[];
  /** Include airports within this many hours by road/rail. 0 = off. */
  nearbyHours: number;
  /** Allow flying out of one airport and home into another (e.g. out from Stansted, back into Bristol). */
  mixAirports: boolean;
  /** Only fly home into this airport. Empty = whichever works out best. */
  returnTo: string;
  /** Optional starting point (e.g. from geolocation). Defaults to the home airport. */
  from?: { lat: number; lon: number } | null;
  adults: number;
  children: number;
}

export type DestinationQuery =
  | { mode: "cities"; cities: string[] }
  | {
      mode: "anywhere";
      maxPerPerson: number;
      /** What the budget is for: flights (with bags and airport travel) or the whole trip. Default "trip". */
      budgetCovers?: "trip" | "flights";
    };

export type DateQuery =
  | { mode: "fixed"; depart: string; return: string }
  | { mode: "flexible"; depart: string; return: string; flexDays: number }
  | {
      mode: "window";
      from: string;
      to: string;
      minNights: number;
      maxNights: number;
      weekendsOnly: boolean;
    }
  | {
      /** The weekend planner: the next few weekends, in the ways they want to travel. */
      mode: "weekends";
      weeks: number;
      leave: LeaveOption[];
      back: BackOption[];
    };

/** When they'd set off on a weekend away. "Evening" means departing from 5pm (after work). */
export type LeaveOption = "thu-evening" | "fri-evening" | "fri" | "sat";
/** When they'd come home. "sun-evening" means flying from 4pm to make the most of Sunday. */
export type BackOption = "sun" | "sun-evening" | "mon";

export interface StayPrefs {
  type: StayType;
  minRating: number; // 0-10
  /** Max straight-line distance from the centre, in km. */
  maxCentreKm: number;
}

export interface SearchRequest {
  groups: TravellerGroup[];
  destination: DestinationQuery;
  dates: DateQuery;
  bags: BagOption;
  stay: StayPrefs;
}

export interface FlightOption {
  id: string;
  source: "sample" | "travelpayouts" | "serpapi" | "firecrawl" | "easyjet";
  origin: string; // airport code, outbound
  /** Airport you fly home into. Same as origin for a normal return ticket. */
  returnAirport: string;
  destination: string; // city code
  destinationAirport: string;
  airline: string; // IATA carrier code, outbound
  returnAirline: string;
  departDate: string; // YYYY-MM-DD (local, origin)
  returnDate: string; // YYYY-MM-DD (local, destination)
  outDepart: string; // ISO UTC
  outArrive: string;
  outStops: number;
  retDepart: string;
  retArrive: string;
  retStops: number;
  /** Longest single layover across both directions, in minutes. */
  maxLayoverMins: number;
  selfTransfer: boolean;
  pricePerPerson: number; // GBP, return, before bags
  bookingUrl: string;
  /** Who the fare was found on (airline or booking site), if known. */
  seller?: string | null;
  /** Separate link for the return flight when it's two one-way tickets. */
  returnBookingUrl: string | null;
  /** How old the cached price is, if known. */
  seenHoursAgo: number | null;
  /** Live prices: the out and back tickets, to re-check them on other countries' sites. */
  liveLegs?: LiveLeg[];
  /** Usual price range for both tickets together, per person (from Google). */
  typical?: [number, number];
  /** Home to a far-away departure hub before the main flight, and back again after. Included in the price. */
  positionOut?: PositioningFlight;
  /** With positioning flights: the main ticket's own departure / return arrival (outDepart/retArrive span the whole chain). */
  mainOutDepart?: string;
  mainRetArrive?: string;
  positionBack?: PositioningFlight;
}

export interface StayOption {
  id: string;
  source: "sample" | "liteapi" | "google" | "booking" | "estimate" | "none";
  name: string;
  type: "hotel" | "apartment";
  rating: number | null; // 0-10
  /** Straight-line distance from the centre, in km. */
  centreKm: number | null;
  /** Estimated public transport minutes to the centre. */
  centreMins: number | null;
  lat: number | null;
  lon: number | null;
  total: number; // GBP for the whole stay
  freeCancellation: boolean | null;
  bookingUrl: string;
}

/** One-way flight, used to build "out from A, back into B" trips. */
export interface OneWayFlight {
  id: string;
  source: "sample" | "travelpayouts" | "serpapi" | "firecrawl" | "easyjet";
  from: string; // airport code (UK) or city code (destination)
  to: string;
  airline: string;
  date: string; // local departure date
  depart: string; // ISO UTC
  arrive: string;
  stops: number;
  layoverMins: number;
  price: number; // per person
  bookingUrl: string;
  seenHoursAgo: number | null;
  seller?: string | null;
  /** Live prices: what's needed to look up this exact flight again. */
  liveLeg?: LiveLeg;
  /** Google's usual price range for this route and date, per person. */
  typical?: [number, number];
  /** Flying from (or home into) a far-away hub: the flight between home and the hub. */
  positioning?: PositioningFlight;
}

/** A short flight to or from a far-away departure hub (Bristol to Amsterdam, for a flight on to Bangkok). A separate ticket. */
export interface PositioningFlight {
  from: string;
  to: string;
  date: string;
  airline: string;
  depart: string;
  arrive: string;
  price: number;
  bookingUrl: string;
}

/** One live one-way ticket: the real airports, date and flight numbers. */
export interface LiveLeg {
  from: string;
  to: string;
  date: string;
  flightNumbers: string[];
}

export interface StayAlternative {
  label: string;
  stay: StayOption;
  /** Public transport to the centre over the trip, all travellers. */
  transportCost: number;
  /** Difference vs the chosen stay, including transport. Negative = cheaper. */
  netVsChosen: number;
  pros: string[];
  cons: string[];
  /** Cost lines and penalties for this stay, so it can be swapped in. */
  costs: CostLine[];
  penalties: Penalty[];
}

/** Same trip with a different pair of airports, for comparison. */
export interface AirportOption {
  out: string;
  back: string;
  pricePerPerson: number;
  /** Change in total cost vs the chosen flights (negative = cheaper). */
  totalDelta: number;
  groundNote: string;
  extraHours: number;
  flags: string[];
  bookingUrl: string;
  returnBookingUrl: string | null;
  /** Everything needed to swap these flights into the trip. */
  leg: GroupLeg;
  costs: CostLine[];
  penalties: Penalty[];
}

/** The same flights priced on another country's booking site. */
export interface MarketPrice {
  market: string; // e.g. "tr"
  countryName: string; // e.g. "Turkish"
  currency: string; // e.g. "TRY"
  /** Per person, in the market's currency. */
  localAmount: number;
  /** Per person, converted to GBP. */
  pricePerPerson: number;
  /** For everyone travelling, in GBP, vs the price we show. Positive = cheaper. */
  saving: number;
  bookingUrl: string;
  /** Live prices are two one-way tickets: the return's link. */
  returnBookingUrl?: string | null;
  seenHoursAgo: number | null;
}

export interface Deal {
  kind: "deal" | "error";
  pctBelow: number;
}

/** What part of the trip a cost or penalty belongs to, so parts can be swapped. */
export type PartKind = "flight" | "stay";

export interface CostLine {
  label: string;
  amount: number;
  estimated: boolean;
  /** "flight": flights, bags and getting to the airports. "stay": accommodation and local transport. */
  kind?: PartKind;
  /** Could be extra: costs some people won't have (a lift to the airport, walking everywhere). */
  optional?: boolean;
}

export interface Penalty {
  label: string;
  amount: number;
  kind?: PartKind;
}

export interface GroupLeg {
  groupId: string;
  people: number;
  airport: string;
  flight: FlightOption;
  groundNote: string;
  extraTravelHours: number;
  /** Set when flying into a nearby airport instead of the city's own, e.g. GRO for Barcelona. */
  viaAirport?: string;
}

export interface Trip {
  id: string;
  /** Shown as flights only: the stay is left out of the cost and the page. */
  flightsOnly?: boolean;
  destination: string; // city code
  depart: string;
  return: string;
  nights: number;
  legs: GroupLeg[];
  stay: StayOption;
  stayEstimated: boolean;
  stayAlternatives: StayAlternative[];
  airportOptions: AirportOption[];
  /** Same flights on other countries' booking sites, cheapest first. Empty if not checked. */
  marketPrices: MarketPrice[];
  deal: Deal | null;
  costs: CostLine[];
  total: number;
  perPerson: number;
  people: number;
  penalties: Penalty[];
  smartScore: number;
  flags: string[];
  why: string;
}

export interface HeatCell {
  total: number;
  perPerson: number;
  estimated: boolean;
  tripId: string;
}

export interface Heatmap {
  title: string;
  dates: string[];
  nights: number[];
  cells: Record<string, HeatCell>; // key `${date}|${nights}`
}

export interface DestinationSummary {
  code: string;
  bestTripId: string;
  perPerson: number;
  total: number;
}

/** A trade-off that saves money compared with the top result. */
export interface Compromise {
  label: string;
  detail: string;
  saving: number;
  tripId: string | null;
}

export interface SearchResponse {
  trips: Trip[];
  /** Names, countries and time zones for every code in the results. */
  places: Record<string, import("./data/places").PlaceInfo>;
  compromises: Compromise[];
  heatmap: Heatmap | null;
  destinations: DestinationSummary[];
  meta: {
    flightSource: string;
    staySource: string;
    sample: boolean;
    combinationsChecked: number;
    tookMs: number;
    warnings: string[];
    /** Paid lookups this search made (repeats served from the shared cache are free). */
    usage?: { serpapi: number; firecrawl: number };
  };
}
