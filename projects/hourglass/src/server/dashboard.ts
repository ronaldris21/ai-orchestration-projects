import "server-only";
// My week (CLK-406): the caller's own time in one week, for every role. Nothing is summed here: both reads are report
// queries (reports.ts), grouped by user, and only the caller's group is kept. So the numbers are the Summary report's,
// and an owner's or admin's answer can't fall back to the whole workspace.
import { z } from "zod";
import { weekStartsOn } from "@/lib/format";
import { line } from "@/lib/input";
import { isCivilDate } from "@/lib/reports/summary-url";
import { addDays, localDate, startOfWeekDate, type WeekStart } from "@/lib/time";
import { getContext } from "./context";
import { getSummaryReport, getWeeklyReport, type SummaryChild } from "./reports";

const TOP_PROJECTS = 5;

const weekParams = z.object({
  /** Any day of the week to show; anything too long or not a string means this week, as a bad date does. */
  week: line(10).optional().catch(undefined),
});

export type MyWeek = {
  /** The caller's civil date now. */
  today: string;
  days: { date: string; seconds: number }[];
  totalSeconds: number;
  billableSeconds: number;
  /** Most time first; a `key` of null holds the entries without a project. */
  projects: SummaryChild[];
};

/** The first day of the week that holds `asked`, or of this week when `asked` names none the reports can show. */
function firstDay(day: string | undefined, today: string, startsOn: WeekStart): string {
  if (day !== undefined && isCivilDate(day)) {
    const first = startOfWeekDate(day, startsOn);
    if (isCivilDate(first) && isCivilDate(addDays(first, 6))) return first;
  }
  return startOfWeekDate(today, startsOn);
}

/** `params` is the page's query as the URL gives it. */
export async function getMyWeek(params: unknown, now = new Date()): Promise<MyWeek> {
  const { week } = weekParams.parse(params);
  const { user } = await getContext();
  const startsOn = weekStartsOn(user.prefs.weekStart);
  const today = localDate(now, user.timezone);
  const from = firstDay(week, today, startsOn);
  const [weekly, summary] = await Promise.all([
    getWeeklyReport({ day: from, group: "user", idle: false }),
    getSummaryReport({ from, to: addDays(from, 6), group: "user", sub: "project" }),
  ]);
  if (!weekly.ok) throw new Error(`my week, days: ${weekly.error}`);
  if (!summary.ok) throw new Error(`my week, projects: ${summary.error}`);
  const row = weekly.value.rows.find((r) => r.key === user.id);
  const mine = summary.value.groups.find((g) => g.key === user.id);
  return {
    today,
    days: weekly.value.days.map((date, i) => ({ date, seconds: row?.days[i] ?? 0 })),
    totalSeconds: mine?.seconds ?? 0,
    billableSeconds: mine?.billableSeconds ?? 0,
    projects: mine?.children.slice(0, TOP_PROJECTS) ?? [],
  };
}
