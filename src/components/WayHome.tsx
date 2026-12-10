"use client";

import { useEffect, useState } from "react";
import { bookingOptions } from "@/lib/airlineSites";
import { money, shortDate, time } from "@/lib/client/format";
import { type PlaceInfo, airportName, cityName, place, remember } from "@/lib/client/places";
import { airlineName } from "@/lib/data/destinations";
import { addDays, hm, todayUK } from "@/lib/dates";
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

const hoursLabel = hm;

type Mode = "nearby" | "hop" | "everywhere";

const INTRO: Record<Mode, string> = {
  nearby: "See every flight home from anywhere you could get to by train, bus or ferry. A cheap flight from another city plus the journey there can beat flying from where you are.",
  hop: "Fancy one more stop? See the cheapest places to fly on to from here, and the cheapest flight home from each, so a spontaneous extra city might cost less than you think.",
  everywhere: "The cheapest flights home to your airport from popular places all over the world.",
};

function BookButton({ airline, from, to, date }: { airline: string; from: string; to: string; date: string }) {
  const route = `${from} → ${to}, ${shortDate(date)}`;
  const b = bookingOptions(airline, { from, to, depart: date, ret: "", adults: 1, children: 0 }, googleFlightsUrl(from, to, date), route)[0];
  return b ? (
    <a className="btn btn-primary btn-small" href={b.url} target="_blank" rel="noopener noreferrer">
      {b.label}
    </a>
  ) : null;
}

export function WayHome({ home }: { home: string }) {
  const t = todayUK();
  const [mode, setMode] = useState<Mode>("nearby");
  const [from, setFrom] = useState("");
  const [homeAirport, setHomeAirport] = useState(home);
  const [changingHome, setChangingHome] = useState(!home);
  const [date, setDate] = useState(addDays(t, 1));
  const [flex, setFlex] = useState<0 | 1 | 2>(1);
  const [hours, setHours] = useState<2 | 4 | 6 | 8>(4);
  const [nights, setNights] = useState("1-3");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ mode: Mode; options: WayHomeOption[]; checked: string[]; sample: boolean } | null>(null);

  useEffect(() => {
    if (!homeAirport && home && !changingHome) setHomeAirport(home);
  }, [home, homeAirport, changingHome]);

  async function search() {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const dates = mode === "hop" ? [date] : Array.from({ length: Math.min(flex, mode === "everywhere" ? 1 : 2) + 1 }, (_, i) => addDays(date, i));
      const [a, b] = nights.split("-").map(Number);
      const res = await fetch("/api/way-home", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, from: mode === "everywhere" ? "" : from, home: homeAirport, dates, hours, nights: Array.from({ length: (b ?? a) - a + 1 }, (_, i) => a + i), adults: 1 }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "That search didn't work.");
      remember(body.places);
      setResult({ ...body, mode });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That search didn't work.");
    } finally {
      setBusy(false);
    }
  }

  const here = from ? place(from) : undefined;
  const local = result?.options.filter((o) => o.km < 40) ?? [];
  const needsFrom = mode !== "everywhere";
  const busyText = mode === "hop" ? "Finding places to fly on to…" : mode === "everywhere" ? "Checking flights home from around the world…" : "Checking every airport you could reach…";

  return (
    <section className="wayhome" aria-label="Find my way home">
      <div className="card wayhome-form">
        <Seg
          label="How to get home"
          value={mode}
          options={[["nearby", "Nearby airports"], ["hop", "Somewhere first"], ["everywhere", "From anywhere"]]}
          onChange={(m) => {
            setMode(m);
            setResult(null);
          }}
        />
        <p style={{ margin: 0 }}>{INTRO[mode]}</p>
        {needsFrom &&
          (from ? (
            <p className="meta" style={{ margin: 0 }}>
              You&apos;re in <b>{cityName(from)}</b> <button type="button" className="btn-link" onClick={() => setFrom("")}>Change</button>
            </p>
          ) : (
            <PlacePicker label="Where are you now?" placeholder="e.g. Madrid or Bangkok" cities onPick={(p: PlaceInfo) => setFrom(p.code)} />
          ))}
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
            <span>{mode === "hop" ? "Fly on from here on" : "Fly home on"}</span>
            <input className="input" type="date" min={t} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          {mode === "hop" ? (
            <label className="field">
              <span>Nights there</span>
              <select className="input" value={nights} onChange={(e) => setNights(e.target.value)}>
                <option value="0-0">None, straight home</option>
                <option value="1-1">1</option>
                <option value="2-2">2</option>
                <option value="3-3">3</option>
                <option value="1-3">1 to 3</option>
              </select>
            </label>
          ) : (
            <label className="field">
              <span>Or later</span>
              <select className="input" value={flex} onChange={(e) => setFlex(Number(e.target.value) as 0 | 1 | 2)}>
                <option value={0}>Just that day</option>
                <option value={1}>Or the day after</option>
                {mode === "nearby" && <option value={2}>Or up to 2 days after</option>}
              </select>
            </label>
          )}
        </div>
        {mode === "nearby" && (
          <>
            <span className="sub-label">How far would you travel to an airport?</span>
            <Seg label="Travel to an airport" value={hours} options={[[2, "2h"], [4, "4h"], [6, "6h"], [8, "8h"]]} onChange={setHours} />
          </>
        )}
        <button type="button" className="btn btn-primary" disabled={(needsFrom && !from) || !homeAirport || busy} onClick={search}>
          {busy ? busyText : "Find my way home"}
        </button>
      </div>

      {error && <p className="notice notice-bad" role="alert">{error}</p>}

      {result && (
        <>
          {result.sample && <p className="notice notice-warn">Sample data: these prices are made up for testing.</p>}
          <p className="meta" style={{ margin: 0 }}>
            {result.mode === "nearby"
              ? `Checked flights home from ${result.checked.length} airport${result.checked.length === 1 ? "" : "s"} within about ${hm(hours)} of ${cityName(from)}.${local.length === 0 ? " No flights home from right where you are on those dates." : ""}`
              : result.mode === "hop"
                ? `Checked ${result.checked.length} places you could fly on to from ${cityName(from)}, and flights home from each.`
                : `Checked flights home from ${result.checked.length} places around the world.`}
          </p>
          {result.options.length === 0 && <p className="notice">Nothing found on those dates. Try another day{result.mode === "nearby" ? " or travelling further" : ""}.</p>}
          <ul className="wayhome-list">
            {result.options.slice(0, 12).map((o, i) => {
              const f = o.flight;
              const tz = place(f.from)?.tz ?? "UTC";
              const homeTz = place(f.to)?.tz ?? "Europe/London";
              const homeLeg = `${shortDate(f.date)} · ${time(f.depart, tz)} → ${time(f.arrive, homeTz)} · ${airlineName(f.airline)} · ${f.stops === 0 ? "direct" : `${f.stops} stop${f.stops > 1 ? "s" : ""}`}`;
              const title = o.hop
                ? `${cityName(from)} → ${cityName(o.hop.to)} → ${airportName(f.to)}`
                : result.mode === "everywhere"
                  ? `${cityName(o.airport)} → ${airportName(f.to)}`
                  : `${o.km < 40 ? `From ${cityName(from)}` : `Via ${cityName(o.airport)}`} → ${airportName(f.to)}`;
              return (
                <li key={`${o.airport}-${o.hop?.to ?? ""}`} className={`card wayhome-item${i === 0 ? " wayhome-best" : ""}`}>
                  <div className="wayhome-head">
                    <div>
                      <b>{title}</b>
                      <br />
                      <span className="meta">
                        {o.hop ? `${o.nights === 0 ? "Straight home" : `${o.nights} night${o.nights === 1 ? "" : "s"} in ${cityName(o.hop.to)}`}` : homeLeg}
                      </span>
                    </div>
                    <div className="wayhome-price">
                      <b className="tabular">{money(o.totalPP)}</b>
                      <span className="meta">{o.hop ? "both flights" : result.mode === "everywhere" ? "flight home" : "all the way home"}</span>
                      {o.savingPP !== null && o.savingPP > 0 && <span className="tag tag-good">Saves {money(o.savingPP)}</span>}
                    </div>
                  </div>
                  <div className="wayhome-parts">
                    {o.hop && (
                      <span>
                        ✈ {cityName(from)} → {cityName(o.hop.to)}, {shortDate(o.hop.date)}
                        {o.hop.airline ? ` · ${o.hop.airline}` : ""}: {money(o.hop.pricePP)}
                      </span>
                    )}
                    <span>
                      ✈ {o.hop ? `${cityName(o.hop.to)} → home, ${homeLeg}` : "Flight home"}: {money(f.pricePP)}
                    </span>
                    {o.overland ? (
                      <span>
                        {o.overland.ferry ? "⛴️" : "🚆"} {o.overland.ferry ? "Train or bus and a ferry" : "Train or bus"} from {cityName(from)}, about {money(o.overland.farePP)} and{" "}
                        {hoursLabel(o.overland.hours)} (est.)
                      </span>
                    ) : (
                      result.mode === "nearby" && <span>🚌 Local transfer to the airport</span>
                    )}
                    {o.hop && o.nights !== undefined && o.nights > 0 && <span className="meta">Plus somewhere to stay for {o.nights} night{o.nights === 1 ? "" : "s"}.</span>}
                  </div>
                  <div className="wayhome-actions">
                    {o.hop && (
                      <a className="btn btn-small" href={googleFlightsUrl(o.hop.from, o.hop.to, o.hop.date)} target="_blank" rel="noopener noreferrer">
                        Flight to {cityName(o.hop.to)}
                      </a>
                    )}
                    <BookButton airline={f.airline} from={f.from} to={f.to} date={f.date} />
                    {o.overland && here && (
                      <a className="btn btn-small" href={transitLink(here.name, o.airport)} target="_blank" rel="noopener noreferrer">Plan the journey there</a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="fineprint">
            {result.mode === "hop"
              ? "Onward flight prices are Google's latest for that day; flights home are live. All prices per person. Book both before you set off."
              : result.mode === "everywhere"
                ? "Live prices per person, one way."
                : "Flight prices are live and per person; train, bus and ferry fares and times are estimates, so check them before booking."}
          </p>
        </>
      )}
    </section>
  );
}
