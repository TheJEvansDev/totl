"use client";

import { destTz, duration, money, shortDate, time, moneyText } from "@/lib/client/format";
import { describeDistance, formatKm } from "@/lib/area";
import { displayCurrency } from "@/lib/client/format";
import { airportName, cityName, place, tzOf } from "@/lib/client/places";
import { currencyForCountry } from "@/lib/currency";
import { airlineName } from "@/lib/data/destinations";
import { useState } from "react";
import { hm } from "@/lib/dates";
import { bookingOptions } from "@/lib/airlineSites";
import { flightCost, optionCost, priceParts, stayCost, swapFlights, swapStay } from "@/lib/customise";
import { airbnbUrl, googleFlightsUrl, mapUrl } from "@/lib/links";
import type { Trip } from "@/lib/types";
import { Sheet } from "./Sheet";
import { Weather } from "./Weather";
import { flagTone } from "./TripCard";

function localMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${amount.toLocaleString("en-GB")} ${currency}`;
  }
}

/** Keyboard and pointer support for a card that can be picked. */
function pickable(selected: boolean, onPick: () => void, label: string) {
  return {
    role: "button" as const,
    tabIndex: 0,
    "aria-pressed": selected,
    "aria-label": label,
    onClick: onPick,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onPick();
      }
    },
  };
}

export function TripDetail({ trip: original, sample, adults, children, onClose }: { trip: Trip; sample: boolean; adults: number; children: number; onClose: () => void }) {
  // The trip as the traveller has customised it (swapped flights or stay).
  const [trip, setTrip] = useState(original);
  const customised = trip.legs[0].flight.id !== original.legs[0].flight.id || trip.stay.id !== original.stay.id;
  const canSwapFlights = trip.legs.length === 1;
  const info = place(trip.destination);
  const dest = { name: cityName(trip.destination), country: info?.country ?? "" };
  const localCurrency = info ? currencyForCountry(info.countryCode) : undefined;
  const payTip = localCurrency && localCurrency !== displayCurrency().code ? localCurrency : null;
  const tz = destTz(trip.destination);
  const penaltyTotal = trip.penalties.reduce((s, p) => s + p.amount, 0);
  const multi = trip.legs.length > 1;
  const parts = priceParts(trip);

  return (
    <Sheet
      title={dest.country ? `${dest.name}, ${dest.country}` : dest.name}
      subtitle={`${shortDate(trip.depart)} → ${shortDate(trip.return)} · ${trip.nights} nights · ${trip.people} traveller${trip.people > 1 ? "s" : ""}`}
      onClose={onClose}
    >
      {sample && <p className="notice notice-warn">Sample data: these prices are made up for testing.</p>}
      {info && <Weather lat={info.lat} lon={info.lon} from={trip.depart} to={trip.return} />}
      {customised ? (
        <div className="notice notice-info custom-banner">
          <span>
            <b>Your version of this trip: {money(trip.total)}</b>
            <br />
            <span className="meta">
              {trip.total === original.total
                ? "Same price as our pick"
                : `${trip.total > original.total ? "+" : "−"}${money(Math.abs(trip.total - original.total))} compared with our pick`}
            </span>
          </span>
          <button type="button" className="btn-link" onClick={() => setTrip(original)}>Back to our pick</button>
        </div>
      ) : trip.why ? (
        <div className="trip-why">{moneyText(trip.why)}</div>
      ) : null}

      <h3>What it costs</h3>
      <table className="breakdown">
        {(
          [
            ["Flights", trip.costs.filter((c) => c.kind === "flight" && !c.optional), parts.flights, ""],
            ["Could be extra", trip.costs.filter((c) => c.optional), parts.extras, "Leave these out if you've got a lift or will walk"],
            ["Where you stay", trip.costs.filter((c) => c.kind === "stay" && !c.optional), parts.stay, ""],
          ] as const
        )
          .filter(([, lines]) => lines.length > 0)
          .map(([title, lines, subtotal, note]) => (
            <tbody key={title} className="breakdown-group">
              <tr className="breakdown-head">
                <th scope="rowgroup" colSpan={2}>
                  {title}
                  {note && <span className="meta"> · {note}</span>}
                </th>
              </tr>
              {lines.map((c, i) => (
                <tr key={i}>
                  <td>
                    {moneyText(c.label)}
                    {c.estimated && <span className="est">est.</span>}
                  </td>
                  <td>{money(c.amount)}</td>
                </tr>
              ))}
              {lines.length > 1 && (
                <tr className="subtotal">
                  <td>{title === "Flights" ? "Flights" : title === "Could be extra" ? "Extras" : "Stay"}</td>
                  <td>{money(subtotal)}</td>
                </tr>
              )}
            </tbody>
          ))}
        <tbody>
          <tr className="total">
            <td>With everything{trip.people > 1 ? ` (${money(trip.perPerson)} per person)` : ""}</td>
            <td>{money(trip.total)}</td>
          </tr>
        </tbody>
      </table>
      <p className="fineprint">
        &ldquo;est.&rdquo; means an estimate from typical prices. Flight prices are the latest seen and are confirmed on the booking site.
      </p>

      {trip.flags.length > 0 && (
        <div className="tags" style={{ marginTop: 8 }}>
          {trip.flags.map((f) => <span key={f} className={flagTone(f)}>{moneyText(f)}</span>)}
        </div>
      )}

      <h3>Flights</h3>
      {trip.legs.map((leg) => {
        const f = leg.flight;
        const airport = { name: airportName(f.origin) };
        const backAirport = { name: airportName(f.returnAirport) };
        // Flying into a nearby airport (e.g. Girona for Barcelona) names it.
        const into = leg.viaAirport ? airportName(leg.viaAirport) : dest.name;
        return (
          <div key={leg.groupId}>
            {multi && <p style={{ fontWeight: 700, margin: "8px 0 0" }}>{leg.groupId}</p>}
            {/* Positioning flights (home to a far-away hub and back) are their own tickets. */}
            {f.positionOut && (
              <FlightRow
                depart={time(f.positionOut.depart, tzOf(f.positionOut.from))}
                arrive={time(f.positionOut.arrive, tzOf(f.positionOut.to))}
                route={`${airportName(f.positionOut.from)} → ${airportName(f.positionOut.to)} · ${airlineName(f.positionOut.airline)}`}
                meta={`${shortDate(f.positionOut.date)} · ${duration(f.positionOut.depart, f.positionOut.arrive)} · separate ticket, ${money(f.positionOut.price)} pp`}
              />
            )}
            <FlightRow
              depart={time(f.mainOutDepart ?? f.outDepart, tzOf(f.positionOut?.to ?? f.origin))}
              arrive={time(f.outArrive, tz)}
              route={`${airportName(f.positionOut?.to ?? f.origin)} → ${into} · ${airlineName(f.airline)}`}
              meta={`${shortDate(f.departDate)} · ${duration(f.mainOutDepart ?? f.outDepart, f.outArrive)} · ${stopsText(f.outStops - (f.positionOut ? 1 : 0))}${f.positionOut ? ` · ${hm(hoursBetween(f.positionOut.arrive, f.mainOutDepart!))} to connect` : ""}`}
            />
            <FlightRow
              depart={time(f.retDepart, tz)}
              arrive={time(f.mainRetArrive ?? f.retArrive, tzOf(f.positionBack?.from ?? f.returnAirport))}
              route={`${into} → ${airportName(f.positionBack?.from ?? f.returnAirport)} · ${airlineName(f.returnAirline)}`}
              meta={`${shortDate(f.returnDate)} · ${duration(f.retDepart, f.mainRetArrive ?? f.retArrive)} · ${stopsText(f.retStops - (f.positionBack ? 1 : 0))}`}
            />
            {f.positionBack && (
              <FlightRow
                depart={time(f.positionBack.depart, tzOf(f.positionBack.from))}
                arrive={time(f.positionBack.arrive, tzOf(f.positionBack.to))}
                route={`${airportName(f.positionBack.from)} → ${airportName(f.positionBack.to)} · ${airlineName(f.positionBack.airline)}`}
                meta={`${shortDate(f.positionBack.date)} · ${duration(f.positionBack.depart, f.positionBack.arrive)} · separate ticket, ${money(f.positionBack.price)} pp · ${hm(hoursBetween(f.mainRetArrive!, f.positionBack.depart))} to connect`}
              />
            )}
            <p className="fineprint">
              Local times. {f.source === "easyjet" ? "Live price from easyJet's own website." : f.source === "serpapi" || f.source === "firecrawl" ? "Live Google Flights price from when you searched." : f.seenHoursAgo !== null ? `Price seen ${f.seenHoursAgo} hours ago.` : "Cached price seen in the last 48 hours."}
              {f.seller ? ` Found on ${f.seller}.` : ""}
              {f.selfTransfer && " Self-transfer: separate tickets, so if the first flight is late the airline won't rebook you."}
              {(f.positionOut || f.positionBack) && " We leave at least 3h between flights, but if you miss a connection the next airline owes you nothing. Travel insurance that covers missed connections is worth having."}
            </p>
          </div>
        );
      })}

      {trip.airportOptions.length > 1 && (
        <>
          <h3>Other airports for these dates</h3>
          <div className="options">
            {trip.airportOptions.map((o) => {
              const chosen = o.leg.flight.id === trip.legs[0].flight.id;
              const delta = Math.round(optionCost(o) - flightCost(trip));
              const name = airportName;
              const via = o.leg.viaAirport && airportName(o.leg.viaAirport);
              const of = o.leg.flight;
              const hubs = [...new Set([of.positionOut?.to, of.positionBack?.from].filter(Boolean) as string[])];
              const title =
                (o.out === o.back ? `${name(o.out)} return` : `Out of ${name(o.out)}, home into ${name(o.back)}`) +
                (hubs.length ? `, connecting in ${hubs.map(name).join(" and ")}` : "") +
                (via ? `, via ${via}` : "");
              return (
                <div
                  key={o.leg.flight.id}
                  className={`option${chosen ? " option-chosen" : ""}${canSwapFlights ? " option-pick" : ""}`}
                  {...(canSwapFlights ? pickable(chosen, () => setTrip(swapFlights(trip, o)), `Use ${title}`) : {})}
                >
                  <div className="option-head">
                    <b>{title}</b>
                    <span className="tabular">{chosen ? "✓ Selected" : delta === 0 ? "Same price" : `${delta > 0 ? "+" : "−"}${money(Math.abs(delta))}`}</span>
                  </div>
                  <div className="meta">
                    {money(o.pricePerPerson)} pp flights · {o.groundNote}
                    {o.extraHours > 0 ? ` · +${hm(o.extraHours)} travel` : ""}
                  </div>
                  {o.flags.length > 0 && <div className="meta">{o.flags.join(" · ")}</div>}
                </div>
              );
            })}
          </div>
          <p className="fineprint">
            {canSwapFlights ? "Tap one to swap it into your trip. " : ""}Prices include flights, bags and getting to and from the airports.
          </p>
        </>
      )}

      <h3>Accommodation</h3>
      {trip.flightsOnly ? (
        <p style={{ margin: 0 }}>Not included: you&apos;re seeing flights only. Switch to &quot;Whole trip&quot; to add the cheapest place to stay.</p>
      ) : trip.stay.source === "none" ? (
        <p style={{ margin: 0 }}>Not included: you&apos;re staying with friends or family, or it&apos;s already booked.</p>
      ) : trip.stayEstimated ? (
        <p style={{ margin: 0 }}>
          Typical price for a {trip.stay.type === "apartment" ? "apartment" : "hotel"} matching your filters. Check the live prices below.
        </p>
      ) : (
        <p style={{ margin: 0 }}>
          <b>{trip.stay.name}</b>
          <br />
          <span className="meta">
            {trip.stay.type === "apartment" ? "Apartment" : "Hotel"}
            {trip.stay.rating ? ` · rated ${trip.stay.rating}/10` : ""}

            {trip.stay.freeCancellation === true ? " · free cancellation" : trip.stay.freeCancellation === false ? " · non-refundable" : ""}
            {trip.stay.source === "booking" ? " · price includes city tax and charges paid at the property" : ""}
          </span>
          {trip.stay.centreKm !== null && (
            <>
              <br />
              <span className="meta">{describeDistance(trip.stay.centreKm)}</span>
            </>
          )}
          {trip.stay.lat !== null && trip.stay.lon !== null && (
            <>
              <br />
              <a className="btn-link" href={mapUrl(trip.stay.lat, trip.stay.lon)} target="_blank" rel="noopener noreferrer">See where it is on a map</a>
            </>
          )}
        </p>
      )}

      {trip.stayAlternatives.length > 1 && (
        <>
          <h3>Where to stay: weighing it up</h3>
          <p className="fineprint" style={{ marginTop: 0 }}>Tap one to swap it into your trip.</p>
          <div className="options">
            {trip.stayAlternatives.map((a) => {
              const chosen = a.stay.id === trip.stay.id;
              const delta = Math.round(optionCost(a) - stayCost(trip));
              const title = `${a.label === "Chosen" ? "Our pick" : a.label}: ${a.stay.name}`;
              return (
              <div
                key={a.stay.id}
                className={`option option-pick${chosen ? " option-chosen" : ""}`}
                {...pickable(chosen, () => setTrip(swapStay(trip, a)), `Stay at ${a.stay.name}`)}
              >
                <div className="option-head">
                  <b>{title}</b>
                  <span className="tabular">
                    {chosen ? "✓ Selected" : delta === 0 ? "Same price" : `${delta > 0 ? "+" : "−"}${money(Math.abs(delta))}`}
                  </span>
                </div>
                <div className="meta">
                  {a.stay.rating ? `${a.stay.rating}/10 · ` : ""}
                  {a.stay.centreKm !== null ? `${formatKm(a.stay.centreKm)} from centre · ` : ""}
                  {money(a.stay.total)}
                  {a.transportCost > 0 ? ` + ${money(a.transportCost)} transport` : ""}
                </div>
                <ul className="proscons">
                  {a.pros.map((p) => <li key={p} className="pro">{moneyText(p)}</li>)}
                  {a.cons.map((c) => <li key={c} className="con">{moneyText(c)}</li>)}
                </ul>
                <span className="row" style={{ gap: 14 }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  <a className="btn-link" href={a.stay.bookingUrl} target="_blank" rel="noopener noreferrer">Check this one</a>
                  {a.stay.lat !== null && a.stay.lon !== null && (
                    <a className="btn-link" href={mapUrl(a.stay.lat, a.stay.lon)} target="_blank" rel="noopener noreferrer">Map</a>
                  )}
                </span>
              </div>
              );
            })}
          </div>
        </>
      )}

      <h3>Book</h3>
      <div className="book">
        {trip.legs.map((leg) => {
          const f = leg.flight;
          const who = multi ? ` (${leg.groupId})` : "";
          // Live tickets record their exact airports (e.g. Stansted, not "London"),
          // which airline sites need to open the search filled in.
          const [outLeg, backLeg] = f.liveLegs ?? [];
          const out = { from: outLeg?.from ?? f.origin, to: outLeg?.to ?? f.destinationAirport };
          const back = { from: backLeg?.from ?? f.destinationAirport, to: backLeg?.to ?? f.returnAirport };
          const position = (pf: NonNullable<typeof f.positionOut>, title: string) => ({
            title: `${title}${who}`,
            airline: pf.airline,
            q: { from: pf.from, to: pf.to, depart: pf.date, ret: "", adults, children },
            url: googleFlightsUrl(pf.from, pf.to, pf.date),
            route: `${pf.from} → ${pf.to}, ${shortDate(pf.date)}`,
          });
          const main = f.returnBookingUrl
            ? [
                { title: `Outbound${who}`, airline: f.airline, q: { ...out, depart: f.departDate, ret: "", adults, children }, url: googleFlightsUrl(out.from, out.to, f.departDate), route: `${out.from} → ${out.to}, ${shortDate(f.departDate)}` },
                { title: `Return${who}`, airline: f.returnAirline, q: { ...back, depart: f.returnDate, ret: "", adults, children }, url: googleFlightsUrl(back.from, back.to, f.returnDate), route: `${back.from} → ${back.to}, ${shortDate(f.returnDate)}` },
              ]
            : [{ title: `Flights${who}`, airline: f.airline, q: { ...out, depart: f.departDate, ret: f.returnDate, adults, children }, url: googleFlightsUrl(out.from, out.to, f.departDate, f.returnDate), route: `${out.from} → ${out.to}` }];
          const tickets = [
            ...(f.positionOut ? [position(f.positionOut, "Flight to the hub")] : []),
            ...main,
            ...(f.positionBack ? [position(f.positionBack, "Flight home from the hub")] : []),
          ];
          return (
            <div key={leg.groupId} className="book">
              {tickets.map((tk) => (
                <div key={tk.title} className="book-group">
                  {tickets.length > 1 || multi ? <div className="book-title">{tk.title}</div> : null}
                  {bookingOptions(tk.airline, tk.q, tk.url, tk.route).map((o) => (
                    <div key={o.label} className="book-option">
                      <a className={`btn ${o.primary ? "btn-primary" : ""}`} href={o.url} target="_blank" rel={`noopener noreferrer${o.sponsored ? " sponsored" : ""}`}>
                        {o.label}
                      </a>
                      <span className="fineprint">{o.note}</span>
                    </div>
                  ))}
                </div>
              ))}
              {f.returnBookingUrl && (
                <p className="fineprint" style={{ margin: 0 }}>{tickets.length === 2 ? "Two" : tickets.length === 3 ? "Three" : "Four"} separate one-way tickets: book them all. If one flight changes, the other airline won&apos;t rebook you.</p>
              )}
            </div>
          );
        })}
        {trip.stay.source !== "none" && (
          <>
            <a className="btn" href={trip.stay.bookingUrl} target="_blank" rel="noopener noreferrer">
              {trip.stayEstimated ? "See accommodation prices" : trip.stay.source === "booking" ? `Check ${trip.stay.name} on Booking.com` : `Check ${trip.stay.name}`}
            </a>
            <a className="btn" href={airbnbUrl(dest, trip.depart, trip.return, adults, children)} target="_blank" rel="noopener noreferrer">
              Compare on Airbnb
            </a>
          </>
        )}
      </div>
      {trip.marketPrices.length > 0 && (
        <>
          <h3>Same flights, other booking sites</h3>
          <p className="fineprint" style={{ marginTop: 0 }}>
            Airlines and booking sites charge different prices depending on which country&apos;s version of the site you book on. These are the
            exact same flights, checked live on Google Flights set to each country.
          </p>
          <div className="options">
            <div className="option option-chosen">
              <div className="option-head">
                <b>Price shown above</b>
                <span className="tabular">{money(trip.legs[0].flight.pricePerPerson)} pp</span>
              </div>
            </div>
            {trip.marketPrices.map((m) => (
              <div key={m.market} className="option">
                <div className="option-head">
                  <b>{m.countryName} site, pay in {m.currency}</b>
                  <span className={`tabular ${m.saving > 0 ? "save-amount" : ""}`}>
                    {m.saving > 0 ? `save ${money(m.saving)}${trip.people > 1 ? " total" : ""}` : m.saving < 0 ? `+${money(-m.saving)}` : "same"}
                  </span>
                </div>
                <div className="meta">
                  {localMoney(m.localAmount, m.currency)} pp ≈ {money(m.pricePerPerson)} pp in your currency
                  {m.seenHoursAgo === 0 ? " · checked live" : m.seenHoursAgo !== null ? ` · seen ${m.seenHoursAgo} hrs ago` : ""}
                </div>
                {m.returnBookingUrl ? (
                  <>
                    <a className="btn-link" href={m.bookingUrl} target="_blank" rel="noopener noreferrer">Check the outbound price</a>{" "}
                    <a className="btn-link" href={m.returnBookingUrl} target="_blank" rel="noopener noreferrer">Check the return price</a>
                  </>
                ) : (
                  <a className="btn-link" href={m.bookingUrl} target="_blank" rel="noopener noreferrer sponsored">Check this price</a>
                )}
              </div>
            ))}
          </div>
          <p className="fineprint">
            To get another country&apos;s price you may need to set the booking site&apos;s country and currency to that country. Pay in that
            currency with a card that has no foreign transaction fees, or the saving can disappear. Some fares are only for residents of
            that country, so check the fare rules before booking. Converted at today&apos;s European Central Bank rate; your card&apos;s rate may differ slightly.
          </p>
        </>
      )}

      {payTip && (
        <p className="notice notice-info" style={{ marginTop: 10 }}>
          <b>Money tip:</b> if a site offers to charge you in {displayCurrency().code} instead of {payTip}, say no. Paying in {payTip} with a
          card that has no foreign transaction fees (such as Revolut, Monzo or Starling) is usually 3-5% cheaper than the site&apos;s own conversion.
        </p>
      )}
      <p className="fineprint">Prices can change. The final price is confirmed on the booking site. Some links earn us a small commission at no cost to you.</p>

      {penaltyTotal > 0 && (
        <>
          <h3>Why it ranks where it does</h3>
          <p className="fineprint" style={{ marginTop: 0 }}>
            Smart ranking adds a cost for things that make a trip less usable. These aren&apos;t charges, just how we compare trips.
          </p>
          <table className="breakdown">
            <tbody>
              {trip.penalties.map((p, i) => (
                <tr key={i}>
                  <td>{p.label}</td>
                  <td>+{money(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Sheet>
  );
}

function stopsText(n: number): string {
  return n <= 0 ? "direct" : `${n} stop${n > 1 ? "s" : ""}`;
}

function hoursBetween(a: string, b: string): number {
  return (Date.parse(b) - Date.parse(a)) / 3_600_000;
}

function FlightRow({ depart, arrive, route, meta }: { depart: string; arrive: string; route: string; meta: string }) {
  return (
    <div className="flight">
      <b>{depart}</b>
      <span>
        {route}
        <br />
        <span className="meta">{meta}</span>
      </span>
      <b>{arrive}</b>
    </div>
  );
}
