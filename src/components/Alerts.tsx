"use client";

import { useEffect, useState } from "react";
import { money, shortDate } from "@/lib/client/format";
import { type PlaceInfo, airportName, cityName, ensurePlaces } from "@/lib/client/places";
import { addDays, todayUK } from "@/lib/dates";
import { PlacePicker } from "./PlacePicker";

// "I'm off these dates and want to go here": saved price alerts, checked once
// a day. Alerts belong to a private key kept in this browser; the server only
// stores its fingerprint. A private link lets you open them on another device.

const KEY_STORE = "totl-alert-key";

export interface AlertView {
  id: string;
  fromAirports: string[];
  destinations: string[];
  dateFrom: string;
  dateTo: string;
  minNights: number;
  maxNights: number;
  maxPricePP: number | null;
  status: "active" | "expired" | "paused";
  lastCheckedAt: string | null;
  best: {
    destination: string;
    from: string;
    back: string;
    depart: string;
    return: string;
    nights: number;
    pricePP: number;
    source: "easyjet" | "calendar";
    previousPricePP?: number;
  } | null;
}

function loadKey(): string | null {
  try {
    return localStorage.getItem(KEY_STORE);
  } catch {
    return null;
  }
}

function saveKey(key: string) {
  try {
    localStorage.setItem(KEY_STORE, key);
  } catch {
    // Private browsing: the alert still exists; the private link is the way back to it.
  }
}

/** A private link opened on another device (#alerts=KEY) adopts that key. */
export function adoptKeyFromLink(): void {
  const m = /[#&]alerts=([A-Za-z0-9_-]{43})/.exec(location.hash);
  if (!m) return;
  saveKey(m[1]);
  history.replaceState(null, "", location.pathname + location.search);
}

export function Alerts({
  home,
  onSearch,
}: {
  home: string;
  /** Work out the full trip for an alert's best dates. */
  onSearch: (from: string, destination: string, depart: string, ret: string) => void;
}) {
  const [key, setKey] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<AlertView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const t = todayUK();
  const [from, setFrom] = useState(home);
  // Once they've chosen to change it, don't put their home airport back.
  const [fromTouched, setFromTouched] = useState(false);
  const [places, setPlaces] = useState<string[]>([]);
  const [dateFrom, setDateFrom] = useState(addDays(t, 30));
  const [dateTo, setDateTo] = useState(addDays(t, 37));
  const [minNights, setMinNights] = useState(2);
  const [maxNights, setMaxNights] = useState(4);
  const [budget, setBudget] = useState("");

  useEffect(() => {
    adoptKeyFromLink();
    const k = loadKey();
    setKey(k);
    if (!k) {
      setLoading(false);
      return;
    }
    fetch("/api/alerts", { headers: { "x-alert-key": k } })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? "Couldn't load your alerts.");
        await ensurePlaces(body.alerts.flatMap((a: AlertView) => [...a.fromAirports, ...a.destinations, a.best?.destination ?? ""].filter(Boolean)));
        setAlerts(body.alerts);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!fromTouched && !from && home) setFrom(home);
  }, [home, from, fromTouched]);

  async function create() {
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/alerts", {
        method: "POST",
        headers: { "content-type": "application/json", ...(key ? { "x-alert-key": key } : {}) },
        body: JSON.stringify({ fromAirports: [from], destinations: places, dateFrom, dateTo, minNights, maxNights, maxPricePP: budget ? Number(budget) : null }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn't save that alert.");
      if (body.key && body.key !== key) {
        saveKey(body.key);
        setKey(body.key);
      }
      await ensurePlaces([body.alert.best?.destination].filter(Boolean));
      setAlerts((a) => [body.alert, ...a]);
      setPlaces([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that alert.");
    } finally {
      setSaving(false);
    }
  }

  async function removeAlert(id: string) {
    if (!key) return;
    setAlerts((a) => a.filter((x) => x.id !== id));
    await fetch(`/api/alerts?id=${id}`, { method: "DELETE", headers: { "x-alert-key": key } }).catch(() => {});
  }

  async function copyLink() {
    if (!key) return;
    try {
      await navigator.clipboard.writeText(`${location.origin}/#alerts=${key}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError("Couldn't copy. Your alerts are still saved in this browser.");
    }
  }

  const canSave = !!from && places.length > 0 && dateTo >= dateFrom && !saving;

  return (
    <section className="alerts" aria-label="Annual leave alerts">
      <div className="card alerts-form">
        <p style={{ marginTop: 0 }}>Tell us when you&apos;re off and where you&apos;d like to go. We check prices every morning and show the cheapest dates here.</p>
        {!from ? (
          <PlacePicker label="Flying from" placeholder="e.g. Bristol or BRS" autoFocus={fromTouched} onPick={(p: PlaceInfo) => setFrom(p.code)} />
        ) : (
          <p className="meta" style={{ margin: 0 }}>
            Flying from <b>{airportName(from)}</b>{" "}
            <button type="button" className="btn-link" onClick={() => { setFromTouched(true); setFrom(""); }}>Change</button>
          </p>
        )}
        {places.length > 0 && (
          <div className="pills">
            {places.map((c) => (
              <span key={c} className="pill">
                {cityName(c)}
                <button type="button" className="pill-x" aria-label={`Remove ${cityName(c)}`} onClick={() => setPlaces(places.filter((x) => x !== c))}>×</button>
              </span>
            ))}
          </div>
        )}
        {places.length < 3 && (
          <PlacePicker
            label={places.length ? "Add another place (up to 3)" : "Where would you like to go?"}
            placeholder="City, country or region, e.g. Lisbon or Italy"
            cities
            countries
            exclude={places}
            onPick={(p) => setPlaces([...places, p.code])}
          />
        )}
        <div className="row">
          <label className="field">
            <span>Off from</span>
            <input className="input" type="date" min={addDays(t, 1)} value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </label>
          <label className="field">
            <span>Back by</span>
            <input className="input" type="date" min={dateFrom} value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </label>
          <label className="field">
            <span>Nights</span>
            <select className="input" value={`${minNights}-${maxNights}`} onChange={(e) => { const [a, b] = e.target.value.split("-").map(Number); setMinNights(a); setMaxNights(b); }}>
              {[[1, 2], [2, 3], [2, 4], [3, 5], [4, 7], [7, 7], [7, 10]].map(([a, b]) => (
                <option key={`${a}-${b}`} value={`${a}-${b}`}>{a === b ? a : `${a} to ${b}`}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Flights budget pp (optional)</span>
            <input className="input" inputMode="numeric" placeholder="e.g. 120" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^0-9]/g, "").slice(0, 5))} />
          </label>
        </div>
        <button type="button" className="btn btn-primary" disabled={!canSave} onClick={create}>
          {saving ? "Saving and checking prices…" : "Watch these dates"}
        </button>
        <p className="fineprint" style={{ margin: 0 }}>Up to 3 alerts. Prices are for return flights per person; hotels are added when you open the full trip.</p>
      </div>

      {error && <p className="notice notice-bad" role="alert">{error}</p>}
      {loading && <p className="meta">Loading your alerts…</p>}

      {alerts.length > 0 && (
        <>
          <h3>Your alerts</h3>
          <ul className="alerts-list">
            {alerts.map((a) => (
              <li key={a.id} className="card alert-item">
                <div className="alert-head">
                  <b>{a.destinations.map(cityName).join(", ")}</b>
                  <button type="button" className="btn-link" onClick={() => removeAlert(a.id)}>Remove</button>
                </div>
                <span className="meta">
                  From {a.fromAirports.map(airportName).join(", ")} · off {shortDate(a.dateFrom)} to {shortDate(a.dateTo)} · {a.minNights === a.maxNights ? a.minNights : `${a.minNights}-${a.maxNights}`} nights
                  {a.maxPricePP ? ` · under ${money(a.maxPricePP)}` : ""}
                </span>
                {a.status === "expired" ? (
                  <p className="meta" style={{ margin: 0 }}>These dates have passed.</p>
                ) : a.best ? (
                  <div className="alert-best">
                    <div>
                      <b>{cityName(a.best.destination)}</b>: {shortDate(a.best.depart)} → {shortDate(a.best.return)}, {a.best.nights} night{a.best.nights > 1 ? "s" : ""}
                      <br />
                      <span className="meta">
                        {a.best.source === "easyjet" ? "easyJet's own fares" : "Typical recent fares; checked live when you open it"}
                        {a.lastCheckedAt ? ` · checked ${shortDate(a.lastCheckedAt.slice(0, 10))}` : ""}
                      </span>
                    </div>
                    <div className="alert-price">
                      <b className={`tabular${a.maxPricePP && a.best.pricePP <= a.maxPricePP ? " good" : ""}`}>{money(a.best.pricePP)}</b>
                      <span className="meta">flights pp</span>
                      {a.best.previousPricePP !== undefined && a.best.previousPricePP > a.best.pricePP && (
                        <span className="tag tag-good">Down {money(a.best.previousPricePP - a.best.pricePP)}</span>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="meta" style={{ margin: 0 }}>No price yet: we&apos;ll check tomorrow morning.</p>
                )}
                {a.best && a.status !== "expired" && (
                  <button type="button" className="btn" onClick={() => onSearch(a.best!.from, a.best!.destination, a.best!.depart, a.best!.return)}>
                    See the full trip for these dates
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p className="fineprint">
            Your alerts are saved in this browser, with no account or email needed.{" "}
            <button type="button" className="btn-link" onClick={copyLink}>{copied ? "Private link copied" : "Copy your private link"}</button> to see them on another
            device. Keep it to yourself: anyone with it can see and remove your alerts.
          </p>
        </>
      )}
    </section>
  );
}
