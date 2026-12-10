"use client";

import { useEffect, useState } from "react";
import { bookingOptions } from "@/lib/airlineSites";
import { money, shortDate, time } from "@/lib/client/format";
import { type PlaceInfo, airportName, cityName, place, remember } from "@/lib/client/places";
import { airlineName } from "@/lib/data/destinations";
import { addDays, todayUK } from "@/lib/dates";
import { googleFlightsUrl } from "@/lib/links";
import type { WayHomeOption } from "@/lib/wayhome";
import { PlacePicker } from "./PlacePicker";
import { Seg } from "./SearchForm";

// "Find my way home": you're away (say Madrid) and want the cheapest way back
// to your airport, from anywhere you could get to by train or bus.

/** Google Maps public transport directions from where they are to the airport. */
function transitLink(from: string, airport: string): string {
  const u = new URL("https://www.google.com/maps/dir/");
  u.searchParams.set("api", "1");
  u.searchParams.set("origin", from);
  u.searchParams.set("destination", `${airportName(airport)} airport`);
  u.searchParams.set("travelmode", "transit");
  return u.toString();
}

function hoursLabel(h: number): string {
  const mins = Math.round(h * 60);
  const hrs = Math.floor(mins / 60);
  const rest = mins % 60;
  if (hrs === 0) return `${rest} mins`;
  return `${hrs} hr${hrs > 1 ? "s" : ""}${rest ? ` ${rest} mins` : ""}`;
}

export function WayHome({ home }: { home: string }) {
  const t = todayUK();
  const [from, setFrom] = useState("");
  const [homeAirport, setHomeAirport] = useState(home);
  const [changingHome, setChangingHome] = useState(!home);
  const [date, setDate] = useState(addDays(t, 1));
  const [flex, setFlex] = useState<0 | 1 | 2>(1);
  const [hours, setHours] = useState<2 | 4 | 6 | 8>(4);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ options: WayHomeOption[]; checked: string[]; sample: boolean } | null>(null);

  useEffect(() => {
    if (!homeAirport && home && !changingHome) setHomeAirport(home);
  }, [home, homeAirport, changingHome]);

  async function search() {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const dates = Array.from({ length: flex + 1 }, (_, i) => addDays(date, i));
      const res = await fetch("/api/way-home", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from, home: homeAirport, dates, hours, adults: 1 }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "That search didn't work.");
      remember(body.places);
      setResult(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That search didn't work.");
    } finally {
      setBusy(false);
    }
  }

  const here = from ? place(from) : undefined;
  const local = result?.options.filter((o) => o.km < 40) ?? [];

  return (
    <section className="wayhome" aria-label="Find my way home">
      <div className="card wayhome-form">
        <p style={{ marginTop: 0 }}>
          Already away? See every flight home from anywhere you could get to by train or bus. A cheap flight from another city plus the train there can beat
          flying from where you are.
        </p>
        {from ? (
          <p className="meta" style={{ margin: 0 }}>
            You&apos;re in <b>{cityName(from)}</b> <button type="button" className="btn-link" onClick={() => setFrom("")}>Change</button>
          </p>
        ) : (
          <PlacePicker label="Where are you now?" placeholder="e.g. Madrid" cities onPick={(p: PlaceInfo) => setFrom(p.code)} />
        )}
        {homeAirport && !changingHome ? (
          <p className="meta" style={{ margin: 0 }}>
            Flying home to <b>{airportName(homeAirport)}</b>{" "}
            <button type="button" className="btn-link" onClick={() => { setChangingHome(true); setHomeAirport(""); }}>Change</button>
          </p>
        ) : (
          <PlacePicker label="Flying home to" placeholder="e.g. Bristol" cities areas onPick={(p) => { setHomeAirport(p.code); setChangingHome(false); }} />
        )}
        <div className="row">
          <label className="field">
            <span>Fly home on</span>
            <input className="input" type="date" min={t} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="field">
            <span>Or later</span>
            <select className="input" value={flex} onChange={(e) => setFlex(Number(e.target.value) as 0 | 1 | 2)}>
              <option value={0}>Just that day</option>
              <option value={1}>Or the day after</option>
              <option value={2}>Or up to 2 days after</option>
            </select>
          </label>
        </div>
        <span className="sub-label">How far would you travel to an airport?</span>
        <Seg label="Travel to an airport" value={hours} options={[[2, "2 hrs"], [4, "4 hrs"], [6, "6 hrs"], [8, "8 hrs"]]} onChange={setHours} />
        <button type="button" className="btn btn-primary" disabled={!from || !homeAirport || busy} onClick={search}>
          {busy ? "Checking every airport you could reach…" : "Find my way home"}
        </button>
      </div>

      {error && <p className="notice notice-bad" role="alert">{error}</p>}

      {result && (
        <>
          {result.sample && <p className="notice notice-warn">Sample data: these prices are made up for testing.</p>}
          <p className="meta" style={{ margin: 0 }}>
            Checked flights home from {result.checked.length} airport{result.checked.length === 1 ? "" : "s"} within about {hours} hours of {cityName(from)}.
            {local.length === 0 && " No flights home from right where you are on those dates."}
          </p>
          {result.options.length === 0 && <p className="notice">No flights home found on those dates. Try another day or travelling further.</p>}
          <ul className="wayhome-list">
            {result.options.slice(0, 12).map((o, i) => {
              const f = o.flight;
              const tz = place(f.from)?.tz ?? "UTC";
              const homeTz = place(f.to)?.tz ?? "Europe/London";
              const route = `${f.from} → ${f.to}, ${shortDate(f.date)}`;
              const options = bookingOptions(f.airline, { from: f.from, to: f.to, depart: f.date, ret: "", adults: 1, children: 0 }, googleFlightsUrl(f.from, f.to, f.date), route);
              return (
                <li key={o.airport} className={`card wayhome-item${i === 0 ? " wayhome-best" : ""}`}>
                  <div className="wayhome-head">
                    <div>
                      <b>
                        {o.km < 40 ? `From ${cityName(from)}` : `Via ${cityName(o.airport)}`} → {airportName(f.to)}
                      </b>
                      <br />
                      <span className="meta">
                        {shortDate(f.date)} · {time(f.depart, tz)} → {time(f.arrive, homeTz)} · {airlineName(f.airline)} · {f.stops === 0 ? "direct" : `${f.stops} stop${f.stops > 1 ? "s" : ""}`}
                      </span>
                    </div>
                    <div className="wayhome-price">
                      <b className="tabular">{money(o.totalPP)}</b>
                      <span className="meta">all the way home</span>
                      {o.savingPP !== null && o.savingPP > 0 && <span className="tag tag-good">Saves {money(o.savingPP)}</span>}
                    </div>
                  </div>
                  <div className="wayhome-parts">
                    <span>✈ Flight {money(f.pricePP)}</span>
                    {o.overland ? (
                      <span>
                        🚆 Train or bus from {cityName(from)}, about {money(o.overland.farePP)} and {hoursLabel(o.overland.hours)} (est.)
                      </span>
                    ) : (
                      <span>🚌 Local transfer to the airport</span>
                    )}
                  </div>
                  <div className="wayhome-actions">
                    {options.slice(0, 1).map((b) => (
                      <a key={b.label} className="btn btn-primary btn-small" href={b.url} target="_blank" rel="noopener noreferrer">{b.label}</a>
                    ))}
                    {o.overland && here && (
                      <a className="btn btn-small" href={transitLink(here.name, o.airport)} target="_blank" rel="noopener noreferrer">Plan the journey there</a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="fineprint">
            Flight prices are live and per person; train and bus fares and times are estimates, so check them before booking. Book the flight once you know you
            can get to the airport in time.
          </p>
        </>
      )}
    </section>
  );
}
