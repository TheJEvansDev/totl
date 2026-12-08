// Weekend dates, shared by the server (search) and the browser (By weekend view).

import { addDays, dayOfWeek, daysBetween, todayUK } from "./dates";

/** Sundays of the next `weeks` weekends, starting with this one if it can still be reached. */
export function weekendSundays(weeks: number): string[] {
  const tomorrow = addDays(todayUK(), 1);
  let sunday = addDays(tomorrow, (7 - dayOfWeek(tomorrow)) % 7);
  // Too late to leave for this weekend (only Sunday left): start with the next one.
  if (daysBetween(tomorrow, sunday) < 1) sunday = addDays(sunday, 7);
  return Array.from({ length: weeks }, (_, i) => addDays(sunday, i * 7));
}
