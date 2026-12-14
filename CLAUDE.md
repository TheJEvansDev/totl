# Totl: notes for Claude

Trip finder (any airport worldwide, UK-first) that ranks trips by **total cost** (flights + bags + getting to
the airport + accommodation + local transport + transfers), not flight price.
The owner doesn't code: explain changes in plain British English, no em dashes.

## Commands

- `npm test`: engine tests (sample data, ~15s). Run after any engine change.
- `npm run typecheck`, `npm run build`
- `npm run dev`: http://localhost:3000

## Where things live

- `src/lib/engine/search.ts`: the core. `runSearch` → round trips per airport →
  `mixedAirportTrips` (one-way pairs, out of A / home into B) → best leg per
  destination+dates (smart and cheapest) → estimated stays → real stays for a
  shortlist (`chooseStay` adds further-out alternatives) → deals → airport
  options → `explain` → heatmap → `findCompromises`.
- `src/lib/engine/costs.ts`: ground costs, penalties, stay commute costs.
- `src/lib/engine/request.ts`: validation of every search (AI plans go through it too).
- `src/lib/config/penalties.ts`: all ranking weights and limits.
- `src/lib/providers/`: `sample.ts` (deterministic fake data), `travelpayouts.ts`
  (flights, cached prices), `liteapi.ts` (hotels), `estimate.ts`. Chosen in
  `index.ts` by env vars. Flights are live only: `serpapi.ts` (Google Flights
  via SerpApi, `SERPAPI_KEY`), one-way lookups per exact date with all airports
  comma-separated (`searchOneWayDates`), capped at `LIMITS.liveLookups` per
  search. Travelpayouts (cached) is no longer wired in; don't bring it back.
  Stays: `googlehotels.ts` (Google Hotels via the same SerpApi key) when
  `SERPAPI_KEY` is set, else LiteAPI (live key needs business details), else
  sample. Live stays price `LIMITS.liveStayLookups` combos; the rest are scaled
  typical prices.
  Firecrawl (`firecrawl.ts`, `FIRECRAWL_API_KEY`): live Google Flights as a
  backup source. Skyscanner's calendar was removed from Firecrawl (Dec 2026);
  the date radar (`firecrawlRadar`) now uses easyJet's own fares, and with no
  guide `spreadOut` spreads live checks across the dates instead of failing.
  Airline-direct (`airlines.ts`): easyJet's own low-fare finder via Firecrawl
  (1 credit per route+direction, a year of flights), merged with Google for
  every date in the search; `sameFlightOnce` dedupes. Firecrawl refuses Ryanair.
  Booking.com stays (`booking.ts`, `withBooking`): merged into the stay pool
  for `LIMITS.bookingStaySearches` searches; totals include excluded charges
  (city tax); hostels (type 203 or `HOSTEL` names) skipped.
- `src/lib/ai/plan.ts`: "Describe your trip" → structured search via Claude.
- `src/lib/data/places.ts`: worldwide airports/cities (server only, from
  `world-airports.json`, rebuilt with `scripts/build-airports.py`), metro city
  codes, country cost tiers, place search. Hand-entered UK airports
  (`airports.ts`) and destinations (`destinations.ts`) override it.
- Departure pickers accept cities ("LON" = all London airports) and areas
  ("MAN+" = an airport plus same-country airports within 90 km), expanded by
  `areaAirports()` via `/api/places?expand=`.
- Flying from a country or region: the form adds `country:GB` / `region:EU`
  as extra departure airports (`departureHubs`, `REGION_HUBS`, max 14). Home
  stays home: one-ways from a far-away hub (`farHub`) get a live positioning
  flight home↔hub (`withPositioning`, same day, ≥`positioningBufferHours`
  to connect, ≤24h on the way back, `positioningDates` dates by cheapest).
  Those lookups are reserved out of `liveLookups`. Trips carry
  `positionOut`/`positionBack` and `mainOutDepart`/`mainRetArrive`; the
  detail shows each ticket with its own Book button. Never shown on other
  countries' booking sites (market check skips them).
- The browser never loads the airport list: names come via `/api/places` and
  `places` in search responses (`src/lib/client/places.ts`).
- Money is GBP on the server. Server text writes amounts as `{£123}`; the UI
  converts with `moneyText()`/`money()` into the chosen currency (`/api/rates`, ECB).
- Booking-country prices (live: top trip only, both one-way tickets re-checked
  with Google's `gl`/`currency` set per country, exact flight numbers only) (`src/lib/markets.ts`, `checkBookingCountries` in
  search.ts): top trips are re-priced on other countries' sites (Travelpayouts
  `market` param). Shown as an option, never added to totals; always with the
  residency/card caveats.
- Stay distance is measured in km (`src/lib/area.ts`); minutes are estimates
  and must be labelled as such.
- First screen asks what they want (`IntentChooser.tsx`): a specific place
  ("pick"), "Surprise me" (anywhere in budget, with "I'm feeling lucky" that
  opens the best trip), or describe (AI). The form hides the destination-mode
  switch once chosen.
- Explore the globe (`Explore.tsx`, `Globe.tsx`, `/api/explore`, `src/lib/explore.ts`):
  MapLibre globe with themed OpenFreeMap tiles; one SerpApi Google Travel Explore
  lookup gives places, cheapest dates and fares (Google's latest, labelled as
  such); tapping runs a live total-cost search for those dates. "I'm feeling
  lucky" flies to one of the 3 cheapest and opens its best trip.
- Results have "Whole trip" / "Flights only" (`flightsOnly()` in customise.ts:
  flight-kind costs only, stay set to none, deduped by flights).
- Book buttons use each ticket's exact airports (`liveLegs`), with a Google
  Flights link (`googleFlightsUrl`) for every ticket as the fallback.
- Weather (`Weather.tsx`): Open-Meteo from the browser; forecast within 15
  days, otherwise the same dates over the last 3 years, labelled "typical".
  Free tier is non-commercial: needs their paid plan once the site earns money.
- Weekend planner (intent "weekends", `DateQuery` mode "weekends"): next N
  weekends; leave Thu evening / Fri after work / Fri / Sat, back Sun / Sun
  evening / Mon. `weekendPlan()` builds pairs plus hour rules
  (`departAfter`/`returnAfter`, local time); `timesOk`/`hourOk` enforce them.
  "By weekend" tab (`WeekendList.tsx`). `src/lib/weekends.ts` is browser-safe.
- Costs: paid lookups go through `SharedCache` (memory + Next data cache, shared
  by all users) and are counted with `track()`/`withUsage()` (`src/lib/usage.ts`);
  each search logs `{event:"search", serpapi, firecrawl}` in Vercel logs.
- Countries and regions as destinations: codes `country:ES` / `region:EU`
  (`isArea`, `areaDestinations`, `REGIONS` in places.ts), offered by the
  picker with `countries`; expanded in `destinationList`. Regions skip the
  home country. Many destinations: live search ranks them with the radar.
- Anywhere budgets can cover flights only (`budgetCovers: "flights"`); if
  nothing is in budget the cheapest trips still show with a warning.
- Database: Supabase project "totl" (ref ocsmmzukznovstlcwmsw, eu-west-2).
  Tables `usage_daily`, `alert_owners`, `alerts`, `fare_history`; RLS on with
  NO policies and no grants to anon/authenticated: only the server touches
  them, via `src/lib/db.ts` (PostgREST + `SUPABASE_SECRET_KEY`, server-only).
  Never add a public key path or client-side Supabase.
- Daily spend cap: `overDailyCap()` before live searches/explore, `addUsage()`
  after (`DAILY_SERPAPI_CAP`, `DAILY_FIRECRAWL_CAP`).
- Alerts (intent "alerts", `Alerts.tsx`, `/api/alerts`, `src/lib/alerts/`):
  no accounts; a random 43-char key in the browser, only its SHA-256 stored
  (`keys.ts`); private link `/#alerts=KEY` (fragment, never sent to servers).
  Max 3 per key, `ALERTS_MAX_ACTIVE` overall. Daily check `/api/cron/alerts`
  (vercel.json, 06:00 UTC, `CRON_SECRET`): lookups shared (`budgetedSources`):
  easyJet direct where it flies (every date) plus a Google round trip per alert
  for a rotating date pair (`pairsForToday`, `googleRoundTrip`); budgets
  `ALERTS_DAILY_CREDITS`, `ALERTS_DAILY_LOOKUPS`. Best kept until cheaper/stale.
  Alert prices are flights only and labelled by source. No email yet.
- Prices lead with flights: cost lines that might not apply (airport travel,
  transfers, day tickets) are `optional`; `priceParts()` splits flights /
  extras / stay for cards, the cost table and "Cheapest" in flights-only view.
- Find my way home (intent "wayhome", `WayHome.tsx`, `/api/way-home`,
  `src/lib/wayhome.ts`), three modes:
  - nearby: every airport reachable overland within N hours (`airportsNear`,
    any country), est. train/coach leg (`overland()`, slower across borders;
    islands/other continents add a ferry estimate via `ACROSS_WATER`).
  - hop: Google Explore one-way from here on a date (`exploreOneWay`, 1 lookup),
    then flights home from the 14 cheapest places after 0-3 nights.
  - everywhere: flights home from 28 popular places spread across continents.
  Home-country places are skipped in hop/everywhere. Flights home: live,
  7 airports per lookup, plus easyJet direct (`flightsHome`).
- Globe regions (`EXPLORE_REGIONS`, Google kgmids) and "2 weeks"; "Everywhere"
  = Google's mix + Asia + North America (3 lookups, cached an hour).
- Times are shown with `hm()` from dates.ts ("3h 45m"), server text included.
- Customising a trip (`src/lib/customise.ts`): tapping an airport option or a
  stay alternative swaps it in without a new search. Relies on cost lines and
  penalties being tagged `kind: "flight" | "stay"`; keep tagging new ones.
- Nearby arrival airports (`nearbyArrivalAirports`, e.g. Girona/Reus for
  Barcelona): searched for up to 3 chosen cities; flights are remapped to the
  city with `leg.viaAirport` set and a coach line (`arrivalTransfer`) instead of
  the usual airport transfer. The transfer line now lives in `legCostLines`.
- If nothing is found, `runSearch` widens to airports within 2 then 3 hours,
  then (not for live prices) to dates a week either side, and says so (`allowWiden`).
- `/api/health` (`src/app/api/health/route.ts`): checks the real flight, hotel
  and rates connections with the deployed keys and shows raw data shapes.
  Never return key values from it.
- `src/components/`: UI. `App.tsx` holds state; `Sheet.tsx` is the swipeable sheet;
  `SearchForm.tsx` is step-by-step (`Step`), folded after a search via `formKey`.
- `src/lib/airlineSites.ts`: airline websites and Book buttons. Budget airlines
  lead with "Book direct", full-service with "Compare on Google Flights". Only add a
  pre-filled `search` link when its format is verified.
- Stay type `none` = staying with friends/family or already booked: no stay costs.
- Bags: `small` (under seat, free), `cabin` (overhead; budget airlines charge,
  `cabinBagFee`), `checked`. Live deals use Google's `typical_price_range`, never
  the spread of fares within one search.
- Theme: Auto/Light/Dark (`ThemeToggle.tsx`), `data-theme` on `<html>`.

## Rules

- Never show sample data as real: it's labelled in the UI and hotel names end "(sample)".
- Never invent demand signals ("X people looking"). Only show what a provider
  actually returns or what we measure ourselves.
- Estimates must be marked `estimated: true` in cost lines.
- Design follows Apple's principles: instant press feedback, sheets leave the
  way they came, respect reduced motion/transparency/contrast, size-specific
  letter-spacing.
- SerpApi was written against docs but not yet tested with a real key.
- Live lookups cost money: never add one without counting it in `lookupsFor`.
