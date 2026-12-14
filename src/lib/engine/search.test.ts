import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, daysBetween, localHour, localToUtc, todayUK } from "../dates";
import { sampleFlights, sampleStays } from "../providers/sample";
import { _internal as lite } from "../providers/liteapi";
import { _internal as tp } from "../providers/travelpayouts";
import { getAirport, getDestination } from "../data/places";
import { parseRequest, expandDates } from "./request";
import { candidateAirports, runSearch } from "./search";

const providers = { flights: sampleFlights, stays: sampleStays };
const start = addDays(todayUK(), 40);

function request(overrides: Record<string, unknown> = {}) {
  return {
    groups: [{ homeAirport: "MAN", extraAirports: [], nearbyHours: 2, adults: 2, children: 0 }],
    destination: { mode: "cities", cities: ["BCN"] },
    dates: { mode: "window", from: start, to: addDays(start, 27), minNights: 2, maxNights: 4, weekendsOnly: false },
    bags: "cabin",
    stay: { type: "any", minRating: 7.5, maxCentreKm: 4 },
    ...overrides,
  };
}

test("time zone conversion round-trips", () => {
  const iso = localToUtc("2027-07-01", 6 * 60 + 30, "Europe/Madrid");
  assert.equal(iso, "2027-07-01T04:30:00.000Z");
  assert.equal(localHour(iso, "Europe/Madrid"), 6.5);
  assert.equal(localToUtc("2027-01-10", 9 * 60, "Europe/London"), "2027-01-10T09:00:00.000Z");
});

test("rejects bad requests with a friendly message", () => {
  const r = parseRequest({ ...request(), groups: [] });
  assert.equal(r.ok, false);
  const bad = parseRequest(request({ dates: { mode: "window", from: start, to: addDays(start, 90), minNights: 2, maxNights: 3 } }));
  assert.equal(bad.ok, false);
});

test("flexible dates expand around the chosen dates", () => {
  const plan = expandDates({ mode: "flexible", depart: start, return: addDays(start, 3), flexDays: 1 });
  // 3x3 shifts, minus the two that change the length by 2 nights.
  assert.equal(plan.pairs.length, 7);
  assert.ok(plan.minNights >= 2 && plan.maxNights <= 4);
});

test("nearby airports from Manchester include Liverpool and Leeds", () => {
  const codes = candidateAirports({ id: "g", homeAirport: "MAN", extraAirports: [], nearbyHours: 2, mixAirports: true, returnTo: "", adults: 1, children: 0 }).map((a) => a.code);
  assert.equal(codes[0], "MAN");
  assert.ok(codes.includes("LPL"));
  assert.ok(codes.includes("LBA"));
});

test("city search returns ranked trips with breakdowns and a heatmap", async () => {
  const parsed = parseRequest(request());
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  assert.ok(res.trips.length > 10);
  assert.ok(res.heatmap && res.heatmap.dates.length > 20);
  for (const t of res.trips) {
    const sum = t.costs.reduce((s, c) => s + c.amount, 0);
    assert.ok(Math.abs(sum - t.total) <= 1, "breakdown adds up to total");
    assert.ok(t.why.length > 0);
    assert.ok(t.smartScore >= t.total);
  }
  // Sorted by smart score.
  for (let i = 1; i < res.trips.length; i++) assert.ok(res.trips[i].smartScore >= res.trips[i - 1].smartScore);
  // Every heatmap cell points to a trip we sent.
  const ids = new Set(res.trips.map((t) => t.id));
  for (const c of Object.values(res.heatmap!.cells)) assert.ok(ids.has(c.tripId));
  assert.ok(res.meta.tookMs < 10_000, `took ${res.meta.tookMs}ms`);
  console.log("top:", res.trips[0].why, res.trips[0].total, "| took", res.meta.tookMs, "ms,", res.meta.combinationsChecked, "combos");
});

test("anywhere search respects the budget", async () => {
  const parsed = parseRequest(request({ destination: { mode: "anywhere", maxPerPerson: 250 } }));
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  assert.ok(res.trips.length > 0);
  assert.ok(res.trips.every((t) => t.perPerson <= 250));
  assert.ok(res.destinations.length > 3);
  console.log("anywhere:", res.destinations.slice(0, 5).map((d) => `${d.code} £${d.perPerson}`).join(", "), "| took", res.meta.tookMs, "ms");
});

test("group mode combines travellers from different airports", async () => {
  const parsed = parseRequest(
    request({
      groups: [
        { id: "Manchester", homeAirport: "MAN", adults: 2 },
        { id: "London", homeAirport: "STN", adults: 1 },
      ],
    }),
  );
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  assert.ok(res.trips.length > 0);
  assert.equal(res.trips[0].legs.length, 2);
  assert.equal(res.trips[0].people, 3);
});

test("Travelpayouts tickets are mapped and filtered", () => {
  assert.deepEqual(tp.monthsBetween("2026-11-20", "2027-01-05"), ["2026-11", "2026-12", "2027-01"]);
  const q = {
    origin: getAirport("STN")!,
    destinations: [getDestination("BCN")!],
    departFrom: "2027-03-01",
    departTo: "2027-03-31",
    minNights: 2,
    maxNights: 4,
    adults: 1,
    children: 0,
  };
  const ticket = {
    origin: "LON", destination: "BCN", origin_airport: "STN", destination_airport: "BCN", price: 61, airline: "FR",
    departure_at: "2027-03-12T06:30:00+00:00", return_at: "2027-03-15T21:10:00+01:00",
    transfers: 0, return_transfers: 0, duration_to: 125, duration_back: 130, link: "/search/STN1203BCN15031?t=abc",
  };
  const opt = tp.toOption(ticket, q, getDestination("BCN")!, "12345");
  assert.ok(opt);
  assert.equal(opt.departDate, "2027-03-12");
  assert.equal(opt.returnDate, "2027-03-15");
  assert.ok(opt.bookingUrl.includes("marker=12345"));
  // Another London airport is kept (and costed as its own airport); one elsewhere isn't.
  assert.equal(tp.toOption({ ...ticket, origin_airport: "LTN" }, q, getDestination("BCN")!)?.origin, "LTN");
  assert.equal(tp.toOption({ ...ticket, origin_airport: "MAN" }, q, getDestination("BCN")!), null);
});

test("LiteAPI rates parse to the lowest price per hotel", () => {
  const rates = lite.parseRates({
    data: [
      { hotelId: "h1", roomTypes: [{ offerRetailRate: { amount: 300 }, rates: [{ cancellationPolicies: { refundableTag: "RFN" } }] }, { offerRetailRate: { amount: 250 }, rates: [] }] },
      { hotelId: "h2", roomTypes: [{ rates: [{ retailRate: { total: [{ amount: 199 }] }, cancellationPolicies: { refundableTag: "NRFN" } }] }] },
    ],
  });
  assert.equal(rates.get("h1")?.total, 250);
  assert.equal(rates.get("h2")?.total, 199);
  assert.equal(rates.get("h2")?.refundable, false);
  assert.deepEqual(lite.occupancies(3, 1), [{ adults: 2, children: [8] }, { adults: 1, children: [] }]);
});

test("sample accommodation has options matching the default filters in every city", async () => {
  const { DESTINATIONS } = await import("../data/destinations");
  const empty: string[] = [];
  for (const d of DESTINATIONS) {
    const r = await sampleStays.search({ destination: d, checkin: start, checkout: addDays(start, 2), adults: 2, children: 0, prefs: { type: "any", minRating: 7.5, maxCentreKm: 4 } });
    if (r.length === 0) empty.push(d.code);
  }
  assert.deepEqual(empty, []);
});

test("can fly out of one airport and home into another", async () => {
  const parsed = parseRequest(
    request({
      groups: [{ homeAirport: "BRS", extraAirports: ["STN", "LGW"], nearbyHours: 0, adults: 2 }],
      destination: { mode: "cities", cities: ["BCN", "AMS"] },
    }),
  );
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  // Every trip shows the other airport pairs it compared, including mixed ones.
  const options = res.trips.flatMap((t) => t.airportOptions);
  const mixedOption = options.find((o) => o.out !== o.back);
  assert.ok(mixedOption, "mixed airport pairs are compared");
  assert.ok(mixedOption.returnBookingUrl, "separate return booking link");

  // Asking to fly home into Bristol only returns trips that land there.
  const homeBrs = parseRequest(
    request({
      groups: [{ homeAirport: "BRS", extraAirports: ["STN", "LGW"], returnTo: "BRS", adults: 2 }],
      destination: { mode: "cities", cities: ["BCN", "AMS"] },
    }),
  );
  assert.ok(homeBrs.ok);
  const resBrs = await runSearch(homeBrs.value, providers);
  assert.ok(resBrs.trips.length > 0);
  assert.ok(resBrs.trips.every((t) => t.legs[0].flight.returnAirport === "BRS"));
  const mixed = resBrs.trips.find((t) => t.legs[0].flight.origin !== "BRS");
  assert.ok(mixed, "some trips fly out of London and home into Bristol");
  assert.ok(mixed.costs.some((c) => c.label.includes("two one-way tickets")));
  console.log("mixed:", mixed.legs[0].flight.origin, "→", mixed.legs[0].flight.returnAirport, "|", mixed.why, "|", mixed.legs[0].groundNote);

  const off = parseRequest(request({ groups: [{ homeAirport: "BRS", extraAirports: ["STN"], mixAirports: false, adults: 2 }] }));
  assert.ok(off.ok);
  const resOff = await runSearch(off.value, providers);
  assert.ok(resOff.trips.every((t) => t.legs[0].flight.returnAirport === t.legs[0].flight.origin));
});

test("accommodation comparison lists further-out options with pros and cons", async () => {
  const parsed = parseRequest(request({ destination: { mode: "cities", cities: ["AMS"] } }));
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  const withAlts = res.trips.filter((t) => t.stayAlternatives.length > 1);
  assert.ok(withAlts.length > 0);
  const t = withAlts[0];
  assert.equal(t.stayAlternatives[0].label, "Chosen");
  assert.ok(t.stay.centreKm === null || t.stay.centreKm <= 4, "chosen stay respects the filter");
  const further = res.trips.flatMap((x) => x.stayAlternatives).find((a) => a.label === "Further out");
  assert.ok(further, "a further-out option is offered");
  assert.ok(further.cons.some((c) => c.includes("km from the centre")));
  assert.ok(further.stay.centreKm! <= 7, "never suggests anywhere remote");
  console.log("further out:", further.stay.name, further.stay.centreKm, "km, net", further.netVsChosen, "|", further.pros.concat(further.cons).join("; "));
});

test("flags deals well below the typical price", async () => {
  const parsed = parseRequest(
    request({
      groups: [{ homeAirport: "MAN", nearbyHours: 2, adults: 1 }],
      destination: { mode: "anywhere", maxPerPerson: 2000 },
      dates: { mode: "window", from: start, to: addDays(start, 40), minNights: 2, maxNights: 5, weekendsOnly: false },
    }),
  );
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  const deals = res.trips.filter((t) => t.deal);
  assert.ok(deals.length > 0, "sample data includes some deals");
  for (const d of deals) assert.ok(d.flags[0].includes("below typical"));
  console.log("deals:", deals.length, deals.slice(0, 3).map((d) => `${d.destination} ${d.deal!.kind} ${d.deal!.pctBelow}%`).join(", "), "| took", res.meta.tookMs, "ms");
});

test("suggests compromises that save money against the top trip", async () => {
  const parsed = parseRequest(request({ destination: { mode: "cities", cities: ["AMS", "BCN"] }, bags: "checked" }));
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  assert.ok(res.compromises.length > 0);
  for (const c of res.compromises) assert.ok(c.saving >= 15);
  assert.ok(res.compromises.some((c) => c.label.includes("small bag")));
  const ids = new Set(res.trips.map((t) => t.id));
  for (const c of res.compromises) if (c.tripId) assert.ok(ids.has(c.tripId));
  console.log("compromises:", res.compromises.map((c) => `${c.label} (£${c.saving})`).join("; "));
});

test("an AI plan becomes a valid search", async () => {
  const { planToRequest } = await import("../ai/toRequest");
  const { defaultRequest } = await import("../../components/SearchForm");
  const plan = {
    summary: "Two of you from Bristol, somewhere warm in March for 4-5 nights, about £350 each",
    assumptions: [],
    homeAirport: "BRS",
    extraAirports: ["STN", "XXX"],
    nearbyHours: 2,
    returnTo: "BRS",
    destinationMode: "cities" as const,
    cities: ["AGP", "FAO", "TCI", "NOPE"],
    maxPerPerson: 350,
    dateMode: "window" as const,
    from: start,
    to: addDays(start, 30),
    minNights: 4,
    maxNights: 5,
    weekendsOnly: false,
    flexDays: 0,
    adults: 2,
    children: 0,
    checkedBag: false,
    stayType: "apartment" as const,
    minRating: 0,
    maxCentreKm: 0,
  };
  const req = planToRequest(plan, defaultRequest("MAN"));
  assert.equal(req.groups[0].homeAirport, "BRS");
  assert.deepEqual(req.groups[0].extraAirports, ["STN"]);
  assert.deepEqual(req.destination, { mode: "cities", cities: ["AGP", "FAO", "TCI"] });
  assert.equal(req.stay.minRating, 7.5);
  const parsed = parseRequest(req);
  assert.ok(parsed.ok, parsed.ok ? "" : parsed.error);
  const res = await runSearch(parsed.value, providers);
  assert.ok(res.trips.length > 0);
});

test("place search finds airports and cities worldwide", async () => {
  const { searchPlaces, getAirport: ga, nearbyAirports } = await import("../data/places");
  assert.equal(searchPlaces("bristol", { cities: false })[0].code, "BRS");
  assert.equal(searchPlaces("new york", { cities: true })[0].code, "NYC");
  assert.equal(searchPlaces("LHR", { cities: false })[0].code, "LHR");
  assert.equal(searchPlaces("málaga", { cities: true })[0].code, "AGP");
  // Every UK airport with scheduled flights is there, not just the hand-entered ones.
  for (const code of ["JER", "GCI", "IOM", "SOU", "NQY", "DND", "KOI", "LSI", "BHD", "LDY"]) assert.ok(ga(code), `${code} missing`);
  const near = nearbyAirports(ga("MAN")!, "GB", 2).map((a) => a.code);
  assert.ok(near.includes("LPL") && !near.includes("DUB"));
});

test("searches from outside the UK, including long-haul", async () => {
  const parsed = parseRequest(
    request({
      groups: [{ homeAirport: "JFK", nearbyHours: 1.5, adults: 2 }],
      destination: { mode: "anywhere", maxPerPerson: 3000 },
      dates: { mode: "window", from: start, to: addDays(start, 20), minNights: 6, maxNights: 7, weekendsOnly: false },
    }),
  );
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  assert.ok(res.trips.length > 0);
  const dests = new Set(res.trips.map((t) => t.destination));
  assert.ok(res.places.JFK && res.places.JFK.tz === "America/New_York");
  for (const t of res.trips.slice(0, 5)) assert.ok(res.places[t.destination], `no name for ${t.destination}`);
  console.log("from JFK:", [...dests].slice(0, 8).join(", "), "| took", res.meta.tookMs, "ms");

  const lh = parseRequest(request({ groups: [{ homeAirport: "LHR", adults: 1 }], destination: { mode: "cities", cities: ["BKK", "NYC"] }, dates: { mode: "window", from: start, to: addDays(start, 14), minNights: 7, maxNights: 9, weekendsOnly: false } }));
  assert.ok(lh.ok);
  const resLh = await runSearch(lh.value, providers);
  assert.ok(resLh.trips.some((t) => t.destination === "BKK") && resLh.trips.some((t) => t.destination === "NYC"));
  const bkk = resLh.trips.find((t) => t.destination === "BKK")!;
  console.log("LHR-BKK:", `£${bkk.legs[0].flight.pricePerPerson} pp`, Math.round((Date.parse(bkk.legs[0].flight.outArrive) - Date.parse(bkk.legs[0].flight.outDepart)) / 3.6e6), "hrs");
});

test("compares the same flights on other countries' booking sites", async () => {
  const parsed = parseRequest(request({ destination: { mode: "cities", cities: ["BCN", "IST"] } }));
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  const checked = res.trips.filter((t) => t.marketPrices.length > 0);
  assert.ok(checked.length > 0, "top trips are compared");
  for (const t of checked) {
    assert.ok(!t.marketPrices.some((m) => m.market === "gb"), "home market isn't compared against itself");
    for (let i = 1; i < t.marketPrices.length; i++) assert.ok(t.marketPrices[i].pricePerPerson >= t.marketPrices[i - 1].pricePerPerson);
    const tr = t.marketPrices.find((m) => m.market === "tr");
    if (tr) assert.ok(tr.localAmount > tr.pricePerPerson * 10, "lira amount is converted");
  }
  const flagged = res.trips.find((t) => t.flags.some((f) => f.startsWith("Cheaper on the")));
  console.log("markets:", checked[0].marketPrices.map((m) => `${m.countryName} ${m.currency} ${m.localAmount} (save £${m.saving})`).join("; "), "| flagged:", flagged?.flags.find((f) => f.startsWith("Cheaper")));
});

test("trips without accommodation (staying with friends or already booked)", async () => {
  const parsed = parseRequest(request({ stay: { type: "none", minRating: 7.5, maxCentreKm: 4 } }));
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  assert.ok(res.trips.length > 0);
  for (const t of res.trips) {
    assert.equal(t.stay.source, "none");
    assert.ok(!t.costs.some((c) => /accommodation|Day tickets/i.test(c.label)), "no stay costs");
    assert.equal(t.stayAlternatives.length, 0);
  }
  assert.ok(!Object.values(res.heatmap!.cells).some((c) => c.estimated), "no typical-price markers");
});

test("booking buttons send budget airlines direct and compare full-service ones", async () => {
  const { bookingOptions } = await import("../airlineSites");
  const q = { from: "MAN", to: "BCN", depart: "2027-03-12", ret: "2027-03-15", adults: 2, children: 1 };
  const fr = bookingOptions("FR", q, "https://compare.example", "MAN → Barcelona");
  assert.equal(fr[0].label, "Book direct with Ryanair");
  assert.ok(fr[0].primary && !fr[0].sponsored);
  const url = new URL(fr[0].url);
  assert.equal(url.searchParams.get("originIata"), "MAN");
  assert.equal(url.searchParams.get("dateIn"), "2027-03-15");
  assert.equal(url.searchParams.get("children"), "1");
  assert.equal(fr.length, 1, "budget airline with a pre-filled link: book direct only");
  const oneWay = new URL(bookingOptions("U2", { ...q, ret: "" }, "x", "r")[0].url);
  assert.equal(oneWay.searchParams.get("isOneWay"), "on");
  const ba = bookingOptions("BA", q, "https://compare.example", "r");
  assert.ok(ba[0].label.startsWith("Compare") && ba[0].primary);
  assert.ok(ba[1].label === "Book direct with British Airways" && ba[1].note.includes("Search MAN to BCN, Fri 12 Mar to Mon 15 Mar"));
  assert.equal(bookingOptions("ZZ", q, "x", "r").length, 1);
});

test("widens to nearby airports when the home airport has no flights", async () => {
  const { DESTINATIONS } = await import("../data/destinations");
  // Find a destination Newquay (a small airport) doesn't fly to in the sample data.
  let missing: string | null = null;
  for (const d of DESTINATIONS) {
    const p = parseRequest(request({ groups: [{ homeAirport: "NQY", nearbyHours: 0, adults: 1 }], destination: { mode: "cities", cities: [d.code] } }));
    assert.ok(p.ok);
    const direct = await sampleFlights.search({
      origin: (await import("../data/places")).getAirport("NQY")!,
      destinations: [d],
      departFrom: start,
      departTo: addDays(start, 27),
      minNights: 2,
      maxNights: 4,
      adults: 1,
      children: 0,
    });
    if (direct.length === 0) {
      missing = d.code;
      break;
    }
  }
  assert.ok(missing, "a route Newquay doesn't serve");
  const parsed = parseRequest(request({ groups: [{ homeAirport: "NQY", nearbyHours: 0, adults: 1 }], destination: { mode: "cities", cities: [missing] }, stay: { type: "none", minRating: 7.5, maxCentreKm: 4 } }));
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  assert.ok(res.trips.length > 0, "found trips from nearby airports");
  assert.ok(/airports within [23] hours/.test(res.meta.warnings[0]));
});

test("sample one-way flights have sensible durations", async () => {
  const { getAirport: ga, getDestination: gd } = await import("../data/places");
  for (const direction of ["out", "back"] as const) {
    const flights = await sampleFlights.searchOneWay({ direction, airport: ga("LHR")!, destinations: [gd("BER")!], dateFrom: start, dateTo: addDays(start, 6), adults: 1, children: 0 });
    assert.ok(flights.length > 0);
    for (const f of flights) {
      const hours = (Date.parse(f.arrive) - Date.parse(f.depart)) / 3.6e6;
      assert.ok(hours > 1 && hours < 3, `${direction} LHR-BER took ${hours} hrs`);
    }
  }
});

test("swapping in alternative flights or stays recalculates the trip", async () => {
  const { swapFlights, swapStay } = await import("../customise");
  const parsed = parseRequest(
    request({ groups: [{ homeAirport: "BRS", extraAirports: ["STN", "LGW"], adults: 2 }], destination: { mode: "cities", cities: ["AMS"] } }),
  );
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  const t = res.trips.find((x) => x.airportOptions.length > 1 && x.stayAlternatives.length > 1);
  assert.ok(t, "a trip with both kinds of alternative");
  const addUp = (x: typeof t) => assert.equal(x.total, Math.round(x.costs.reduce((s, c) => s + c.amount, 0)));

  const other = t.airportOptions.find((o) => o.leg.flight.id !== t.legs[0].flight.id)!;
  const swapped = swapFlights(t, other);
  addUp(swapped);
  assert.equal(swapped.legs[0].flight.id, other.leg.flight.id);
  // The change in total matches what the option said it would be.
  assert.ok(Math.abs(swapped.total - t.total - other.totalDelta) <= 2, `${swapped.total - t.total} vs ${other.totalDelta}`);
  assert.equal(swapped.stay.id, t.stay.id, "stay unchanged");

  const alt = t.stayAlternatives.find((a) => a.stay.id !== t.stay.id)!;
  const both = swapStay(swapped, alt);
  addUp(both);
  assert.equal(both.stay.id, alt.stay.id);
  assert.equal(both.legs[0].flight.id, other.leg.flight.id, "flights kept");
  assert.ok(Math.abs(both.total - swapped.total - alt.netVsChosen) <= 2, `${both.total - swapped.total} vs ${alt.netVsChosen}`);
});

test("departure search offers whole cities and areas", async () => {
  const { searchPlaces, areaAirports } = await import("../data/places");
  const london = searchPlaces("london", { cities: true, areas: true });
  assert.equal(london[0].code, "LON");
  assert.deepEqual(areaAirports("LON"), ["LHR", "LGW", "STN", "LTN", "LCY", "SEN"]);
  const manchester = searchPlaces("manchester", { cities: true, areas: true });
  const area = manchester.find((r) => r.type === "area");
  assert.ok(area && area.code === "MAN+", "Manchester area offered");
  const codes = areaAirports("MAN+");
  assert.equal(codes[0], "MAN");
  assert.ok(codes.includes("LPL"), `Manchester area: ${codes.join(",")}`);
  assert.ok(!codes.includes("DUB"), "stays in the same country");
  console.log("areas:", "MAN+ →", codes.join(","), "| BRS+ →", areaAirports("BRS+").join(","), "| NYC →", areaAirports("NYC").join(","));
});

test("can fly into a nearby airport (Girona or Reus for Barcelona) with the coach costed in", async () => {
  const parsed = parseRequest(request({ groups: [{ homeAirport: "STN", extraAirports: [], nearbyHours: 0, adults: 1, children: 0 }] }));
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  assert.ok(res.trips.every((t) => t.destination === "BCN"));
  const legs = res.trips.flatMap((t) => [...t.legs, ...t.airportOptions.map((o) => o.leg)]);
  const via = legs.filter((l) => l.viaAirport);
  assert.ok(via.length > 0, "no trips via a nearby airport");
  assert.ok(via.every((l) => ["GRO", "REU"].includes(l.viaAirport!) && l.flight.destinationAirport === l.viaAirport));
  assert.ok(legs.some((l) => !l.viaAirport), "Barcelona's own airport should still be there");
  const option = res.trips.flatMap((t) => t.airportOptions).find((o) => o.leg.viaAirport)!;
  const coach = option.costs.find((c) => c.label.startsWith("Coach between"));
  assert.ok(coach && coach.amount > 0 && coach.estimated && coach.kind === "flight");
  assert.ok(option.penalties.some((p) => /\d+h( \d+m)? each way/.test(p.label)));
  // Every trip has exactly one transfer line, tagged as part of the flights.
  for (const t of res.trips) {
    const transfers = t.costs.filter((c) => /^(Coach between|Airport transfers)/.test(c.label));
    assert.equal(transfers.length, 1);
    assert.equal(transfers[0].kind, "flight");
  }
});

test("falls back to the nearest dates with prices when the exact dates have none", async () => {
  // Fares only exist from 5 days after the chosen dates.
  const from = addDays(start, 5);
  const sparse = {
    ...sampleFlights,
    search: async (q: Parameters<typeof sampleFlights.search>[0]) => (await sampleFlights.search({ ...q, departFrom: from > q.departFrom ? from : q.departFrom })).filter((f) => f.departDate >= from),
    searchOneWay: async (q: Parameters<typeof sampleFlights.searchOneWay>[0]) => (await sampleFlights.searchOneWay(q)).filter((f) => f.date >= from),
  };
  const parsed = parseRequest(request({ groups: [{ homeAirport: "BRS", nearbyHours: 3, adults: 1, returnTo: "BRS" }], dates: { mode: "flexible", depart: start, return: addDays(start, 3), flexDays: 1 } }));
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, { flights: sparse, stays: sampleStays });
  assert.ok(res.trips.length > 0, "found trips on nearby dates");
  assert.ok(res.trips.every((t) => t.depart >= from && t.legs[0].flight.returnAirport === "BRS"));
  assert.match(res.meta.warnings[0], /nearest dates/);
});

test("live prices: searches exact dates with all airports per lookup, within the lookup limit", async () => {
  const { lookupsFor } = await import("../providers/serpapi");
  let spent = 0;
  const live = {
    ...sampleFlights,
    live: true,
    search: async () => [],
    searchOneWayDates: async (q: import("../providers/types").LiveOneWayQuery) => {
      spent += lookupsFor(q);
      const all = await Promise.all(
        q.airports.map((airport) => sampleFlights.searchOneWay({ ...q, airport, dateFrom: q.dates[0], dateTo: q.dates[q.dates.length - 1] })),
      );
      return all.flat().filter((f) => q.dates.includes(f.date));
    },
  };
  const parsed = parseRequest(request({ groups: [{ homeAirport: "BRS", nearbyHours: 3, adults: 1, returnTo: "BRS" }], dates: { mode: "flexible", depart: start, return: addDays(start, 6), flexDays: 3 } }));
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, { flights: live, stays: sampleStays });
  assert.ok(res.trips.length > 0);
  assert.ok(res.trips.every((t) => t.legs[0].flight.returnAirport === "BRS"));
  assert.ok(spent > 0 && spent <= 30, `spent ${spent} lookups`);
  // A month-long window needs too many lookups: checks are spread across it, within the limit, and it says so.
  const big = parseRequest(request({ dates: { mode: "window", from: start, to: addDays(start, 27), minNights: 2, maxNights: 7, weekendsOnly: false } }));
  assert.ok(big.ok);
  spent = 0;
  const bigRes = await runSearch(big.value, { flights: live, stays: sampleStays });
  assert.ok(spent <= 30, `spent ${spent}`);
  assert.ok(bigRes.meta.warnings.some((w) => /spread across your dates/.test(w)));
  const departs = [...new Set(bigRes.trips.map((t) => t.depart))].sort();
  assert.ok(departs.length > 1 && daysBetween(departs[0], departs[departs.length - 1]) > 7, "checked dates span the window");
});

test("Google Flights (SerpApi) results map to one-way flights", async () => {
  const { toOneWay } = await import("../providers/serpapi");
  const it = {
    flights: [
      { departure_airport: { id: "BRS", time: "2026-12-01 06:10" }, arrival_airport: { id: "AMS", time: "2026-12-01 08:30" }, duration: 80, airline: "KLM", flight_number: "KL 1050" },
      { departure_airport: { id: "AMS", time: "2026-12-01 10:00" }, arrival_airport: { id: "GRO", time: "2026-12-01 12:15" }, duration: 135, airline: "KLM", flight_number: "KL 1665" },
    ],
    layovers: [{ duration: 90, id: "AMS" }],
    price: 123,
  };
  const destOf = new Map([["BCN", "BCN"], ["GRO", "GRO"]]);
  const f = toOneWay(it, new Set(["BRS"]), destOf, "out", "https://www.google.com/travel/flights?x")!;
  assert.equal(f.from, "BRS");
  assert.equal(f.to, "GRO");
  assert.equal(f.airline, "KL");
  assert.equal(f.stops, 1);
  assert.equal(f.layoverMins, 90);
  assert.equal(f.date, "2026-12-01");
  assert.equal(f.depart, "2026-12-01T06:10:00.000Z");
  assert.equal(f.arrive, "2026-12-01T11:15:00.000Z");
  // Flights to somewhere else, or from an airport they didn't pick, are dropped.
  assert.equal(toOneWay(it, new Set(["CWL"]), destOf, "out", ""), null);
});

test("live other-country prices only count the exact same flights", async () => {
  const { serpapiFlights } = await import("../providers/serpapi");
  const { marketByCode } = await import("../markets");
  const { getRates } = await import("../rates");
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.hostname !== "serpapi.com") throw new Error("offline");
    const gl = url.searchParams.get("gl");
    const numbers = url.searchParams.get("departure_id") === "BRS" ? ["U2 1"] : ["U2 2"];
    const body = {
      search_metadata: { google_flights_url: `https://www.google.com/travel/flights?gl=${gl}` },
      // A cheaper but different flight, which must be ignored, then the same one.
      other_flights: [
        { price: 1, flights: [{ flight_number: "FR 9" }] },
        ...(gl === "tr" ? [{ price: 1500, flights: numbers.map((n) => ({ flight_number: n })) }] : []),
      ],
    };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  try {
    const flight = {
      liveLegs: [
        { from: "BRS", to: "BCN", date: "2026-12-01", flightNumbers: ["U2 1"] },
        { from: "BCN", to: "BRS", date: "2026-12-05", flightNumbers: ["U2 2"] },
      ],
    } as import("../types").FlightOption;
    const quotes = await serpapiFlights("test").checkMarkets(flight, getAirport("BRS")!, getDestination("BCN")!, [marketByCode("es")!, marketByCode("tr")!], 1, 0);
    assert.equal(quotes.length, 1, "only Türkiye had the same flights");
    const { rates } = await getRates();
    assert.equal(quotes[0].market, "tr");
    assert.equal(quotes[0].localAmount, 3000);
    assert.equal(quotes[0].pricePerPerson, Math.round(3000 / rates.TRY));
    assert.match(quotes[0].returnBookingUrl!, /gl=tr/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("cabin bags cost extra on budget airlines; a small bag is free", async () => {
  const { bagCost } = await import("./costs");
  const ryanair = { airline: "FR", returnAirline: "U2" } as import("../types").FlightOption;
  const ba = { airline: "BA", returnAirline: "BA" } as import("../types").FlightOption;
  assert.equal(bagCost(ryanair, "small", 2), 0);
  assert.ok(bagCost(ryanair, "cabin", 2) > 0);
  assert.equal(bagCost(ba, "cabin", 2), 0);
  assert.ok(bagCost(ryanair, "checked", 1) > bagCost(ryanair, "cabin", 1));
});

test("Google Hotels results map to stays with km from the centre and a 10-point rating", async () => {
  const { toStay } = await import("../providers/googlehotels");
  const bcn = getDestination("BCN")!;
  const s = toStay(
    { name: "Hotel Test", type: "hotel", property_token: "abc", gps_coordinates: { latitude: 41.39, longitude: 2.17 }, total_rate: { extracted_lowest: 412.4 }, overall_rating: 4.3, link: "https://example.com" },
    3,
    bcn,
    "",
  )!;
  assert.equal(s.total, 412);
  assert.equal(s.rating, 8.6);
  assert.ok(s.centreKm !== null && s.centreKm < 1);
  assert.equal(s.type, "hotel");
  // No total: nightly rate times nights. Holiday rentals count as apartments.
  const r = toStay({ name: "Flat", type: "vacation rental", gps_coordinates: { latitude: 41.4, longitude: 2.19 }, rate_per_night: { extracted_lowest: 80 } }, 3, bcn, "u")!;
  assert.equal(r.total, 240);
  assert.equal(r.type, "apartment");
  assert.equal(toStay({ name: "No price", gps_coordinates: { latitude: 41.4, longitude: 2.19 } }, 3, bcn, ""), null);
});

test("hostels aren't offered as hotels", async () => {
  const { HOSTEL } = await import("../providers/googlehotels");
  for (const n of ["Generator Barcelona", "Urbany Hostel BCN GO!", "Sant Jordi Hostels Sagrada Familia"]) assert.ok(HOSTEL.test(n), n);
  for (const n of ["Hotel Rec Barcelona", "Hostal Grau", "Seventy Barcelona"]) assert.ok(!HOSTEL.test(n), n);
});

test("live searches with too many dates use the price calendar to pick the cheapest ones", async () => {
  const { lookupsFor } = await import("../providers/serpapi");
  const { pickCheapPairs } = await import("./search");
  // Unit: cheapest pairs first, within the limit.
  const out = new Map([["2026-12-01", 10], ["2026-12-02", 50]]);
  const back = new Map([["2026-12-04", 10], ["2026-12-05", 50]]);
  const pairs = [["2026-12-02", "2026-12-05"], ["2026-12-01", "2026-12-04"], ["2026-12-01", "2026-12-05"]];
  const picked = pickCheapPairs(pairs, out, back, (ps) => new Set(ps.flatMap((p) => p)).size, 2);
  assert.deepEqual(picked, [["2026-12-01", "2026-12-04"]]);

  // Engine: a month-long window no longer fails; it checks the cheapest dates.
  let spent = 0;
  const asked: string[] = [];
  const live = {
    ...sampleFlights,
    live: true,
    airportsPerLookup: 7,
    search: async () => [],
    searchOneWayDates: async (q: import("../providers/types").LiveOneWayQuery) => {
      spent += lookupsFor(q);
      if (q.direction === "out") asked.push(...q.dates);
      const all = await Promise.all(q.airports.map((airport) => sampleFlights.searchOneWay({ ...q, airport, dateFrom: q.dates[0], dateTo: q.dates[q.dates.length - 1] })));
      return all.flat().filter((f) => q.dates.includes(f.date));
    },
  };
  const cheapDay = addDays(start, 10);
  const radar = {
    async cheapestByDate() {
      const m = new Map<string, number>();
      for (let i = 0; i < 60; i++) m.set(addDays(start, i), addDays(start, i) === cheapDay || addDays(start, i) === addDays(cheapDay, 3) ? 9 : 80);
      return m;
    },
  };
  const big = parseRequest(request({ groups: [{ homeAirport: "BRS", nearbyHours: 0, adults: 1 }], dates: { mode: "window", from: start, to: addDays(start, 27), minNights: 2, maxNights: 7, weekendsOnly: false } }));
  assert.ok(big.ok);
  const res = await runSearch(big.value, { flights: live, stays: sampleStays, radar });
  assert.ok(res.trips.length > 0);
  assert.ok(spent <= 30, `spent ${spent}`);
  assert.ok(asked.includes(cheapDay), "the guide's cheapest day was checked live");
  assert.ok(res.meta.warnings.some((w) => /easyJet's own fares/.test(w)));
});

test("Firecrawl's Google Flights results map to one-way flights", async () => {
  const { gfToOneWay, parseCalendar } = await import("../providers/firecrawl");
  const f = gfToOneWay(
    {
      price: { amount: 21, currency: "GBP" },
      segments: [{ airline: "FR", flight_number: "3161", origin: "BRS", destination: "BCN", departure_local: "2026-11-30T07:15:00", arrival_local: "2026-11-30T10:25:00" }],
    },
    "out",
    "BRS",
    "BCN",
    "https://www.google.com/travel/flights",
  )!;
  assert.equal(f.price, 21);
  assert.equal(f.depart, "2026-11-30T07:15:00.000Z");
  assert.equal(f.arrive, "2026-11-30T09:25:00.000Z");
  assert.deepEqual(f.liveLeg?.flightNumbers, ["FR 3161"]);
  assert.equal(parseCalendar({ days: [{ date: "2026-11-30", amount: 20.67 }, { date: "2026-12-01", amount: null }] }).size, 1);
});

test("easyJet's own fares: parsed, merged with Google without duplicates, and cover every date", async () => {
  const { easyjetToOneWay } = await import("../providers/airlines");
  const { sameFlightOnce } = await import("./search");
  const ej = easyjetToOneWay(
    { flightNumber: "2705", departureAirport: "BRS", arrivalAirport: "BCN", outboundPrice: 28.99, departureDateTime: "2026-11-30T06:45:00", arrivalDateTime: "2026-11-30T09:50:00" },
    "out",
    "BRS",
    "BCN",
  )!;
  assert.equal(ej.price, 28.99);
  assert.equal(ej.depart, "2026-11-30T06:45:00.000Z");
  assert.equal(ej.arrive, "2026-11-30T08:50:00.000Z");
  assert.match(ej.bookingUrl, /easyjet\.com/);
  // The same flight from Google at £29: kept once, at easyJet's price.
  const google = { ...ej, id: "gf-x", source: "serpapi" as const, price: 29, bookingUrl: "https://www.google.com/travel/flights" };
  const merged = sameFlightOnce([google, ej]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].source, "easyjet");

  // Engine: airline fares reach dates the Google checks skipped.
  const { lookupsFor } = await import("../providers/serpapi");
  const live = {
    ...sampleFlights,
    live: true,
    airportsPerLookup: 7,
    search: async () => [],
    searchOneWayDates: async (q: import("../providers/types").LiveOneWayQuery) => {
      void lookupsFor(q);
      return [];
    },
  };
  const day = addDays(start, 3);
  const back = addDays(day, 3);
  const direct = {
    routesFor: () => 1,
    async oneWays(q: import("../providers/types").LiveOneWayQuery) {
      const f = q.direction === "out" ? { from: "BRS", to: "BCN", date: day } : { from: "BCN", to: "BRS", date: back };
      if (!q.dates.includes(f.date)) return [];
      return [
        easyjetToOneWay(
          { flightNumber: "1", departureAirport: f.from, arrivalAirport: f.to, outboundPrice: 20, departureDateTime: `${f.date}T09:00:00`, arrivalDateTime: `${f.date}T12:00:00` },
          q.direction,
          "BRS",
          "BCN",
        )!,
      ];
    },
  };
  const parsed = parseRequest(request({ groups: [{ homeAirport: "BRS", nearbyHours: 0, adults: 1 }], dates: { mode: "flexible", depart: day, return: back, flexDays: 1 } }));
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, { flights: live, stays: sampleStays, direct });
  assert.ok(res.trips.some((t) => t.depart === day && t.return === back && t.legs[0].flight.airline === "U2"));
});

test("Booking.com stays include charges paid at the property, skip hostels, and merge with Google Hotels", async () => {
  const { bookingToStay, withBooking } = await import("../providers/booking");
  const bcn = getDestination("BCN")!;
  const q = { destination: bcn, checkin: "2026-11-30", checkout: "2026-12-05", adults: 2, children: 0, prefs: { type: "any" as const, minRating: 7.5, maxCentreKm: 4 } };
  const hotel = { hotel_id: 1, name: "Hotel Test", accommodation_type_id: 204, latitude: 41.39, longitude: 2.17, price: { amount: 300, currency: "GBP" }, excluded_charges: { amount: 34.9, currency: "GBP" }, review_score: 8.4, url: "https://www.booking.com/hotel/es/test.html" };
  const s = bookingToStay(hotel, bcn, q)!;
  assert.equal(s.total, 335, "city tax added");
  assert.match(s.bookingUrl, /checkin=2026-11-30/);
  assert.equal(bookingToStay({ ...hotel, accommodation_type_id: 203 }, bcn, q), null, "hostel type skipped");
  assert.equal(bookingToStay({ ...hotel, name: "Generator Barcelona", accommodation_type_id: 204 }, bcn, q), null, "hostel name skipped");

  // Merging: the same hotel from both sources is kept once, at the lower price.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, data: { alexandria: [{ data: { results: [hotel] } }] } }))) as typeof fetch;
  try {
    const google = { id: "g", label: "G", sample: false, search: async () => [{ ...s, id: "gh-1", source: "google" as const, total: 360 }] };
    const merged = await withBooking(google, "k", 1).search(q);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].source, "booking");
    assert.equal(merged[0].total, 335);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("flights-only view drops the stay and keeps every flight cost", async () => {
  const { flightsOnly, flightCost } = await import("../customise");
  const parsed = parseRequest(request());
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  const t = res.trips[0];
  const f = flightsOnly(t);
  assert.equal(f.total, Math.round(flightCost(t)));
  assert.ok(f.total < t.total);
  assert.ok(f.costs.every((c) => c.kind === "flight"));
  assert.equal(f.stay.source, "none");
  assert.equal(f.stayAlternatives.length, 0);
  assert.ok(f.flightsOnly);
});

test("usage counts paid calls once; repeats come from the cache", async () => {
  const { withUsage } = await import("../usage");
  const { serpapiFlights } = await import("../providers/serpapi");
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response(JSON.stringify({ best_flights: [], other_flights: [] }));
  }) as typeof fetch;
  try {
    const q = { direction: "out" as const, airports: [getAirport("BRS")!], destinations: [getDestination("BCN")!], dates: ["2027-03-03"], adults: 1, children: 0 };
    const first = await withUsage(() => serpapiFlights("k").searchOneWayDates!(q));
    const again = await withUsage(() => serpapiFlights("k").searchOneWayDates!(q));
    assert.equal(first.usage.serpapi, 1);
    assert.equal(again.usage.serpapi, 0);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("weekend planner: right dates, after-work Friday and Sunday-evening rules", async () => {
  const { dayOfWeek } = await import("../dates");
  const plan = expandDates({ mode: "weekends", weeks: 4, leave: ["fri-evening", "thu-evening"], back: ["sun-evening", "mon"] });
  assert.ok(plan.weekends);
  for (const p of plan.pairs) {
    assert.ok([4, 5].includes(dayOfWeek(p.depart)), `leaves Thu or Fri: ${p.depart}`);
    assert.ok([0, 1].includes(dayOfWeek(p.return)), `back Sun or Mon: ${p.return}`);
  }
  for (const d of Object.keys(plan.departAfter!)) assert.equal(plan.departAfter![d], 17);
  for (const d of Object.keys(plan.returnAfter!)) assert.equal(dayOfWeek(d), 0, "only Sunday has an hour rule; Monday is any time");
  // "Friday any time" beats "Friday after work".
  const loose = expandDates({ mode: "weekends", weeks: 2, leave: ["fri-evening", "fri"], back: ["sun"] });
  assert.equal(Object.keys(loose.departAfter!).length, 0);
  // Validation.
  assert.equal(parseRequest(request({ dates: { mode: "weekends", weeks: 4, leave: [], back: ["sun"] } })).ok, false);

  // Engine: every trip respects the hours.
  const parsed = parseRequest(request({ groups: [{ homeAirport: "MAN", nearbyHours: 0, adults: 1 }], dates: { mode: "weekends", weeks: 4, leave: ["fri-evening"], back: ["sun-evening"] } }));
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  assert.ok(res.trips.length > 0, "found weekend trips");
  for (const t of res.trips) {
    const f = t.legs[0].flight;
    assert.equal(dayOfWeek(t.depart), 5);
    assert.ok(localHour(f.outDepart, getAirport(f.origin)!.tz) >= 17, `leaves after 5pm: ${f.outDepart}`);
    assert.ok(localHour(f.retDepart, getDestination(t.destination)!.tz) >= 16, `home flight after 4pm: ${f.retDepart}`);
  }
});

test("anywhere budgets: flights-only budgets count flights, and over-budget results still show", async () => {
  const { flightCost } = await import("../customise");
  const weekends = { mode: "weekends", weeks: 4, leave: ["fri-evening", "sat"], back: ["sun"] };
  const flightsBudget = parseRequest(request({ groups: [{ homeAirport: "BRS", nearbyHours: 0, adults: 1 }], destination: { mode: "anywhere", maxPerPerson: 100, budgetCovers: "flights" }, dates: weekends }));
  assert.ok(flightsBudget.ok);
  const res = await runSearch(flightsBudget.value, providers);
  assert.ok(res.trips.length > 0);
  // Either everything is within £100 of flights, or it says so and shows the cheapest anyway.
  const within = res.trips.every((t) => flightCost(t) / t.people <= 100);
  assert.ok(within || res.meta.warnings.some((w) => /Nothing under/.test(w)));

  // An impossible all-in budget: a clear note and the cheapest trips, not a blank page.
  const tiny = parseRequest(request({ destination: { mode: "anywhere", maxPerPerson: 5 }, dates: weekends }));
  assert.ok(tiny.ok);
  const none = await runSearch(tiny.value, providers);
  assert.ok(none.trips.length > 0, "still shows the cheapest trips");
  assert.match(none.meta.warnings.join(" "), /Nothing under .* for flights and a place to stay/);
});

test("search a whole country or region", async () => {
  const { searchPlaces } = await import("../data/places");
  assert.equal(searchPlaces("spain", { cities: true, countries: true })[0].code, "country:ES");
  assert.equal(searchPlaces("europe", { cities: true, countries: true })[0].code, "region:EU");
  const parsed = parseRequest(request({ groups: [{ homeAirport: "BRS", nearbyHours: 0, adults: 1 }], destination: { mode: "cities", cities: ["country:IT"] } }));
  assert.ok(parsed.ok, "country codes pass validation");
  const res = await runSearch(parsed.value, providers);
  assert.ok(res.trips.length > 0);
  assert.ok(res.trips.every((t) => getDestination(t.destination)?.countryCode === "IT"), "only Italian places");
  assert.ok(new Set(res.trips.map((t) => t.destination)).size > 1, "more than one place compared");
  assert.equal(res.places["country:IT"]?.name, "Italy");
  // A region from the UK means abroad.
  const eu = parseRequest(request({ groups: [{ homeAirport: "BRS", nearbyHours: 0, adults: 1 }], destination: { mode: "cities", cities: ["region:EU"] } }));
  assert.ok(eu.ok);
  const euRes = await runSearch(eu.value, providers);
  assert.ok(euRes.trips.every((t) => getDestination(t.destination)?.countryCode !== "GB"));
});

test("alerts: validated, cheapest dates found, lookups shared and within budget", async () => {
  const { parseAlert, cheapestPair, bestFor, budgetedSources, pairsForToday, datePairs } = await import("../alerts/check");
  const from = addDays(start, 0);
  const to = addDays(start, 8);
  assert.equal(parseAlert({ fromAirports: ["XXX"], destinations: ["BCN"], dateFrom: from, dateTo: to }).ok, false);
  const p = parseAlert({ fromAirports: ["BRS"], destinations: ["BCN", "LIS", "country:IT", "PRG"], dateFrom: from, dateTo: to, minNights: 2, maxNights: 3, maxPricePP: 120 });
  assert.ok(p.ok);
  assert.equal(p.value.destinations.length, 3, "at most 3 places");

  const out = new Map([[addDays(from, 1), 30], [addDays(from, 2), 10]]);
  const back = new Map([[addDays(from, 4), 15], [addDays(from, 5), 5]]);
  assert.deepEqual(cheapestPair(out, back, { ...p.value, minNights: 2, maxNights: 3 }), { depart: addDays(from, 2), ret: addDays(from, 5), price: 15 });

  // Google date pairs rotate through the window day by day.
  const a = { ...p.value, destinations: ["BCN"] };
  assert.ok(datePairs(a).length > 2);
  assert.notDeepEqual(pairsForToday(a, 1, "2027-01-01"), pairsForToday(a, 1, "2027-01-02"));

  // Two alerts on the same route: each lookup made once. Budgets stop new ones.
  let ej = 0;
  let gf = 0;
  const { fares, roundTrip, spent } = budgetedSources(
    {
      serves: (x, y) => [x, y].every((c) => ["BRS", "BCN"].includes(c)),
      easyjet: async () => (ej++, new Map([[addDays(from, 2), 10], [addDays(from, 5), 5]])),
      roundTrip: async (homes, aways) => (gf++, { pricePP: 12, from: homes[0], to: aways[0] }),
    },
    { credits: 2, lookups: 1 },
  );
  const first = await bestFor(a, fares, roundTrip, 1);
  const second = await bestFor(a, fares, roundTrip, 1);
  assert.equal(ej, 2, "BRS>BCN and BCN>BRS once each");
  assert.equal(gf, 1, "one Google lookup, shared");
  assert.deepEqual(spent(), { credits: 2, lookups: 1 });
  assert.ok(first && second && first.pricePP === 12 && first.source === "google", "the cheaper of easyJet (15) and Google (12)");
  // A route easyJet doesn't fly, with the Google budget used up: nothing new this run.
  const thai = await bestFor({ ...a, destinations: ["BKK"] }, fares, roundTrip, 1);
  assert.equal(thai, null);
});


test("find my way home: flights home from airports you can reach overland", async () => {
  const { findWaysHome, overland, parseWayHome } = await import("../wayhome");
  assert.equal(parseWayHome({ from: "MAD", home: "BRS", dates: [], hours: 4 }).ok, false);
  const p = parseWayHome({ from: "MAD", home: "BRS", dates: [addDays(start, 0), addDays(start, 1)], hours: 6, adults: 1 });
  assert.ok(p.ok);
  const o = overland(430, "ES");
  assert.ok(o.hours > 2 && o.hours < 5 && o.farePP > 20 && o.farePP < 80, "Madrid to Málaga by train: hours and fare in a sensible range");
  const { options, checked } = await findWaysHome(p.value, { flights: sampleFlights });
  assert.ok(checked.includes("MAD") && checked.includes("AGP"), "Madrid and Málaga are both checked");
  // Islands count, with a ferry added to the estimate.
  const palma = options.find((x) => x.airport === "PMI");
  if (palma) assert.ok(palma.overland?.ferry, "Palma needs a ferry from Madrid");
  assert.ok(overland(300, "ES", false, true).hours > overland(300, "ES").hours + 2);
  assert.ok(!checked.includes("OPO"), "Porto is a long coach ride from Madrid, not within 6 hours");
  assert.ok(options.length > 0);
  for (const x of options) {
    assert.equal(x.flight.to, "BRS");
    const cc = getAirport(x.airport)!.countryCode;
    if (x.overland) assert.equal(x.totalPP, Math.round(x.flight.pricePP + x.overland.farePP));
    else assert.equal(x.totalPP, Math.round(x.flight.pricePP + overland(x.km, cc).farePP));
  }
  assert.ok(options.every((x, i) => i === 0 || options[i - 1].totalPP <= x.totalPP), "cheapest way home first");
});

test("way home: fly somewhere first, and from anywhere in the world", async () => {
  const { findWaysHome, parseWayHome } = await import("../wayhome");
  const { sampleExplore } = await import("../explore");
  const explore = async (from: string, date: string) => sampleExplore({ from, length: "weekend", month: 0 }).map((p) => ({ ...p, depart: date, return: date }));
  const day = addDays(start, 0);

  const hop = parseWayHome({ mode: "hop", from: "BCN", home: "BRS", dates: [day], nights: [1, 2, 3] });
  assert.ok(hop.ok);
  const h = await findWaysHome(hop.value, { flights: sampleFlights, explore });
  assert.ok(h.options.length > 0, "found somewhere to hop to");
  for (const o of h.options) {
    assert.ok(o.hop && o.hop.from === "BCN" && o.hop.date === day);
    assert.ok(o.nights! >= 1 && o.nights! <= 3);
    assert.equal(o.totalPP, Math.round(o.hop.pricePP + o.flight.pricePP));
    assert.notEqual(getDestination(o.hop.to)?.countryCode, "GB", "not elsewhere in the home country");
  }

  const ev = parseWayHome({ mode: "everywhere", home: "BRS", dates: [day] });
  assert.ok(ev.ok, "no 'where are you now' needed");
  const e = await findWaysHome(ev.value, { flights: sampleFlights });
  const continents = new Set(e.checked.map((c) => getAirport(c)?.continent));
  assert.ok(continents.size >= 3, `checked places on ${continents.size} continents`);
  assert.ok(e.checked.every((c) => getAirport(c)?.countryCode !== "GB"));

  const asia = sampleExplore({ from: "BRS", length: "fortnight", month: 0, region: "asia" });
  assert.ok(asia.length > 0 && asia.every((p) => getAirport(p.code)?.continent === "AS" || getDestination(p.code)), "Asia only");
});

test("flying from a far-away hub adds a positioning flight from home, with time to connect", async () => {
  const parsed = parseRequest(
    request({
      groups: [{ homeAirport: "BRS", extraAirports: ["AMS", "CDG", "FRA"], nearbyHours: 0, mixAirports: true, adults: 1, children: 0 }],
      destination: { mode: "cities", cities: ["BKK"] },
      dates: { mode: "window", from: start, to: addDays(start, 20), minNights: 7, maxNights: 10, weekendsOnly: false },
      bags: "small",
      stay: { type: "none", minRating: 7.5, maxCentreKm: 4 },
    }),
  );
  assert.ok(parsed.ok);
  const res = await runSearch(parsed.value, providers);
  assert.ok(res.trips.length > 0);
  const options = res.trips.flatMap((t) => t.airportOptions.map((o) => o.leg.flight).concat(t.legs.map((l) => l.flight)));
  const positioned = options.filter((f) => f.positionOut || f.positionBack);
  assert.ok(positioned.length > 0, "some options fly from a hub abroad");
  for (const f of options) {
    // Never left stranded at a foreign hub: every trip starts and ends at home.
    assert.equal(f.origin, "BRS");
    assert.equal(f.returnAirport, "BRS");
  }
  for (const f of positioned) {
    if (f.positionOut) {
      assert.equal(f.positionOut.from, "BRS");
      assert.ok(Date.parse(f.mainOutDepart!) - Date.parse(f.positionOut.arrive) >= 3 * 3_600_000);
      assert.ok(f.pricePerPerson > f.positionOut.price);
    }
    if (f.positionBack) {
      assert.equal(f.positionBack.to, "BRS");
      assert.ok(Date.parse(f.positionBack.depart) - Date.parse(f.mainRetArrive!) >= 3 * 3_600_000);
    }
  }
});

test("a country or region as a departure expands to its main airports", async () => {
  const { areaAirports } = await import("../data/places");
  const uk = areaAirports("country:GB");
  assert.ok(uk.includes("LHR") && uk.includes("MAN") && uk.length <= 14);
  const eu = areaAirports("region:EU");
  assert.ok(eu.includes("AMS") && eu.includes("FRA"));
});
