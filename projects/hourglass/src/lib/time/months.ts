// Civil months, for the date picker and the calendar's names. A date is a "YYYY-MM-DD" string.
import { formatInTimeZone } from "date-fns-tz";
import { addDays, startOfWeekDate, type WeekStart } from "./zone";

/** A civil date in a date-fns pattern, for fixed names: month titles and weekday names. */
export function civilLabel(date: string, pattern: string): string {
  return formatInTimeZone(new Date(`${date}T12:00:00Z`), "UTC", pattern);
}

/** The first day of the month `months` away from the month that holds `date`. */
export function monthStart(date: string, months = 0): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7)) - 1 + months;
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
}

/** A month as rows of seven, from `weekStartsOn`; the cells of neighbouring months are null. */
export function monthWeeks(month: string, weekStartsOn: WeekStart): (string | null)[][] {
  const first = startOfWeekDate(month, weekStartsOn);
  const weeks: (string | null)[][] = [];
  for (let day = first; day < monthStart(month, 1); day = addDays(day, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(day, i)).map((d) => (d.slice(0, 7) === month.slice(0, 7) ? d : null)));
  }
  return weeks;
}
