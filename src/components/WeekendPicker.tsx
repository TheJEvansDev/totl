"use client";

import type { BackOption, LeaveOption } from "@/lib/types";

const LEAVE: [LeaveOption, string, string][] = [
  ["thu-evening", "Thursday evening", "From 5pm. Often cheaper than Friday"],
  ["fri-evening", "Friday after work", "From 5pm"],
  ["fri", "Friday, any time", "If you can take the day off"],
  ["sat", "Saturday", "Any time"],
];

const BACK: [BackOption, string, string][] = [
  ["sun", "Sunday, any time", ""],
  ["sun-evening", "Sunday evening", "From 4pm, to make the most of it"],
  ["mon", "Monday", "Often cheaper than Sunday"],
];

export type WeekendDates = { mode: "weekends"; weeks: number; leave: LeaveOption[]; back: BackOption[] };

export function defaultWeekends(): WeekendDates {
  return { mode: "weekends", weeks: 6, leave: ["fri-evening", "sat"], back: ["sun"] };
}

/** "Fri after work or Sat → Sun" for the folded summary. */
export function describeWeekends(d: WeekendDates): string {
  const short: Record<string, string> = {
    "thu-evening": "Thu evening",
    "fri-evening": "Fri after work",
    fri: "Fri",
    sat: "Sat",
    sun: "Sun",
    "sun-evening": "Sun evening",
    mon: "Mon",
  };
  return `Next ${d.weeks} weekends: ${d.leave.map((x) => short[x]).join(" or ")} → ${d.back.map((x) => short[x]).join(" or ")}`;
}

function toggle<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

/** Choose how many weekends to look at and the ways they'd travel. */
export function WeekendPicker({ value, onChange }: { value: WeekendDates; onChange: (d: WeekendDates) => void }) {
  return (
    <div className="weekend-picker">
      <label className="field">
        <span>How far ahead</span>
        <select className="input" value={value.weeks} onChange={(e) => onChange({ ...value, weeks: Number(e.target.value) })}>
          {[2, 4, 6, 8, 12].map((n) => (
            <option key={n} value={n}>Next {n} weekends</option>
          ))}
        </select>
      </label>
      <fieldset className="choice-group">
        <legend>Leave on</legend>
        {LEAVE.map(([id, title, note]) => (
          <label key={id} className="choice">
            <input type="checkbox" checked={value.leave.includes(id)} onChange={() => onChange({ ...value, leave: toggle(value.leave, id) })} />
            <span>
              <b>{title}</b>
              {note && <span className="meta"> · {note}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="choice-group">
        <legend>Come back on</legend>
        {BACK.map(([id, title, note]) => (
          <label key={id} className="choice">
            <input type="checkbox" checked={value.back.includes(id)} onChange={() => onChange({ ...value, back: toggle(value.back, id) })} />
            <span>
              <b>{title}</b>
              {note && <span className="meta"> · {note}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      {(value.leave.length === 0 || value.back.length === 0) && <p className="notice notice-warn" style={{ margin: 0 }}>Choose at least one way to leave and one to come back.</p>}
      <p className="fineprint" style={{ margin: 0 }}>
        Friday and Sunday are the busiest days to fly, so they cost most. Tick Thursday evening or Monday too and we&apos;ll show you when that&apos;s cheaper.
      </p>
    </div>
  );
}
