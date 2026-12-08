"use client";

import { useEffect, useState } from "react";
import { addDays, daysBetween, todayUK } from "@/lib/dates";

// Weather for the trip's dates from Open-Meteo (free, no key, called from the
// browser). Within about two weeks: the real forecast. Further out: what the
// same dates were like over the last three years, labelled as typical.
//
// Docs: https://open-meteo.com/en/docs

type Day = { date: string; max: number; min: number; rain: number | null; code: number | null };
type Result =
  | { kind: "forecast"; days: Day[] }
  | { kind: "typical"; max: number; min: number; rainyDays: number; nights: number };

const FORECAST_DAYS = 15;

/** WMO weather codes to an emoji and a word. */
function describe(code: number | null): [string, string] {
  if (code === null) return ["", ""];
  if (code === 0) return ["☀️", "Sunny"];
  if (code <= 2) return ["🌤️", "Mostly sunny"];
  if (code === 3) return ["☁️", "Cloudy"];
  if (code === 45 || code === 48) return ["🌫️", "Fog"];
  if (code >= 71 && code <= 77) return ["❄️", "Snow"];
  if (code >= 95) return ["⛈️", "Storms"];
  if (code >= 51) return ["🌧️", "Rain"];
  return ["", ""];
}

const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

async function load(lat: number, lon: number, from: string, to: string, signal: AbortSignal): Promise<Result | null> {
  const today = todayUK();
  if (to <= addDays(today, FORECAST_DAYS)) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=auto&start_date=${from}&end_date=${to}`;
    const body = await (await fetch(url, { signal })).json();
    const d = body.daily;
    if (!d?.time) return null;
    return {
      kind: "forecast",
      days: d.time.map((date: string, i: number) => ({
        date,
        max: d.temperature_2m_max[i],
        min: d.temperature_2m_min[i],
        rain: d.precipitation_probability_max?.[i] ?? null,
        code: d.weather_code?.[i] ?? null,
      })),
    };
  }
  // The same dates in each of the last three years.
  const nights = Math.max(1, daysBetween(from, to));
  const years = [1, 2, 3].map((n) => {
    const shift = (d: string) => `${Number(d.slice(0, 4)) - n - Math.max(0, Number(from.slice(0, 4)) - Number(today.slice(0, 4)))}${d.slice(4)}`;
    return [shift(from), shift(to)] as const;
  });
  const results = await Promise.all(
    years.map(async ([a, b]) => {
      const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}&start_date=${a}&end_date=${b}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto`;
      const body = await (await fetch(url, { signal })).json();
      return body.daily as { temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_sum: number[] } | undefined;
    }),
  );
  const ok = results.filter((r): r is NonNullable<typeof r> => !!r?.temperature_2m_max?.length);
  if (ok.length === 0) return null;
  const maxes = ok.flatMap((r) => r.temperature_2m_max.filter((x) => x !== null));
  const mins = ok.flatMap((r) => r.temperature_2m_min.filter((x) => x !== null));
  const rainyShare = avg(ok.map((r) => r.precipitation_sum.filter((p) => p >= 1).length / r.precipitation_sum.length));
  return { kind: "typical", max: avg(maxes), min: avg(mins), rainyDays: Math.round(rainyShare * (nights + 1)), nights: nights + 1 };
}

export function Weather({ lat, lon, from, to }: { lat: number; lon: number; from: string; to: string }) {
  const [result, setResult] = useState<Result | null | "loading">("loading");
  useEffect(() => {
    const ctrl = new AbortController();
    setResult("loading");
    load(lat, lon, from, to, ctrl.signal)
      .then(setResult)
      .catch(() => setResult(null));
    return () => ctrl.abort();
  }, [lat, lon, from, to]);

  if (result === "loading") return <p className="meta weather">Checking the weather…</p>;
  if (!result) return null;
  if (result.kind === "typical") {
    return (
      <p className="weather">
        Usually about <b>{Math.round(result.max)}°C</b> by day and {Math.round(result.min)}°C at night, with rain on about {result.rainyDays} of{" "}
        {result.nights} days.
        <br />
        <span className="fineprint">Typical weather: these dates over the last three years, not a forecast.</span>
      </p>
    );
  }
  return (
    <div className="weather">
      <div className="weather-days">
        {result.days.map((d) => {
          const [icon, word] = describe(d.code);
          return (
            <div key={d.date} className="weather-day" title={word}>
              <span className="meta">{dayFmt.format(new Date(`${d.date}T00:00:00Z`))}</span>
              <span aria-hidden="true">{icon}</span>
              <b className="tabular">{Math.round(d.max)}°</b>
              {d.rain !== null && <span className="meta tabular">{d.rain}% rain</span>}
            </div>
          );
        })}
      </div>
      <span className="fineprint">Forecast from Open-Meteo. It can change, especially more than a few days out.</span>
    </div>
  );
}
