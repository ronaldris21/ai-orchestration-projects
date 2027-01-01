import { formatInTimeZone } from "date-fns-tz";
import { addDays, localDate, startOfWeekDate, type WeekStart } from "@/lib/dates";
import { formatDuration } from "@/lib/time";
import { type DisplayPrefs, type Preferences, weekStartsOn } from "./preferences";

export type Formatter = {
  readonly timeZone: string;
  readonly weekStartsOn: WeekStart;
  /** In the user's duration format. */
  duration(seconds: number): string;
  /** Always `h:mm:ss`: the running timer, the tab title and the values of duration inputs, which must parse back. */
  durationExact(seconds: number): string;
  time(instant: Date): string;
  wallClock(clock: string, bare?: boolean): string;
  timeRange(start: Date, end: Date): { text: string; extraDays: number };
  /**
   * A range in words: the times, with the date on both ends when the local days differ. A `running` range ends at the
   * moment `end`, which is worded "now".
   */
  span(start: Date, end: Date, running?: boolean): string;
  /** A civil date ("2026-12-05"). The year shows on request, and always in `YYYY-MM-DD`. */
  date(civil: string, opts?: { weekday?: boolean; year?: boolean }): string;
  weekday(civil: string): string;
  /** Never carries the year, for a chart axis where space is tight. */
  axisDate(civil: string): string;
  dateRange(first: string, last: string, now: Date): string;
  dayLabel(instant: Date, now: Date): string;
  weekLabel(weekStartDate: string, now: Date): string;
};

const DATE_PATTERNS: Record<Preferences["dateFormat"], { short: string; long: string; axis: string }> = {
  "MM/DD/YYYY": { short: "MMM d", long: "MMM d, yyyy", axis: "MMM d" },
  "DD/MM/YYYY": { short: "d MMM", long: "d MMM yyyy", axis: "d MMM" },
  "YYYY-MM-DD": { short: "yyyy-MM-dd", long: "yyyy-MM-dd", axis: "MM-dd" },
};

export function createFormatter({ timeZone, weekStart, dateFormat, timeFormat, durationFormat }: DisplayPrefs): Formatter {
  const startsOn = weekStartsOn(weekStart);
  const clock = timeFormat === "24h" ? "HH:mm" : "h:mm a";
  const patterns = DATE_PATTERNS[dateFormat];
  const civilText = (civil: string, pattern: string) => formatInTimeZone(new Date(`${civil}T12:00:00Z`), "UTC", pattern);

  const time = (instant: Date) => formatInTimeZone(instant, timeZone, clock);
  const date: Formatter["date"] = (civil, { weekday, year } = {}) => {
    const pattern = year ? patterns.long : patterns.short;
    return civilText(civil, weekday ? `EEE, ${pattern}` : pattern);
  };
  const dateRange: Formatter["dateRange"] = (first, last, now) =>
    `${date(first)} – ${date(last, { year: last.slice(0, 4) !== localDate(now, timeZone).slice(0, 4) })}`;

  return {
    timeZone,
    weekStartsOn: startsOn,
    duration: (seconds) => formatDuration(seconds, durationFormat),
    durationExact: (seconds) => formatDuration(seconds, "full"),
    time,
    wallClock: (text, bare) => formatInTimeZone(new Date(`2000-01-01T${text}:00Z`), "UTC", bare && timeFormat !== "24h" ? "h:mm" : clock),
    timeRange(start, end) {
      const days = (Date.parse(localDate(end, timeZone)) - Date.parse(localDate(start, timeZone))) / 86_400_000;
      return { text: `${time(start)} – ${time(end)}`, extraDays: Math.round(days) };
    },
    span(start, end, running) {
      const [from, to] = [localDate(start, timeZone), localDate(end, timeZone)];
      const sameDay = from === to;
      const first = sameDay ? time(start) : `${date(from)}, ${time(start)}`;
      if (running) return `${first} – now`;
      return `${first} – ${sameDay ? time(end) : `${date(to)}, ${time(end)}`}`;
    },
    date,
    weekday: (civil) => civilText(civil, "EEEE"),
    axisDate: (civil) => civilText(civil, patterns.axis),
    dateRange,
    dayLabel(instant, now) {
      const day = localDate(instant, timeZone);
      const today = localDate(now, timeZone);
      if (day === today) return "Today";
      if (day === addDays(today, -1)) return "Yesterday";
      return date(day, { weekday: true });
    },
    weekLabel(weekStartDate, now) {
      const thisWeek = startOfWeekDate(localDate(now, timeZone), startsOn);
      if (weekStartDate === thisWeek) return "This week";
      if (weekStartDate === addDays(thisWeek, -7)) return "Last week";
      return dateRange(weekStartDate, addDays(weekStartDate, 6), now);
    },
  };
}
