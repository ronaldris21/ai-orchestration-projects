import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { TimesheetGrid } from "@/components/timesheet/timesheet-grid";
import { WeekPicker } from "@/components/timesheet/week-picker";
import { PickerCatalogProvider } from "@/components/tracker/picker-catalog";
import { parseCalendarParams, visibleDates } from "@/lib/calendar/nav";
import { createFormatter, displayPrefs } from "@/lib/format";
import { addDays, startOfLocalDay } from "@/lib/time";
import { buildSheet } from "@/lib/timesheet/sheet";
import { getContext } from "@/server/context";
import { loadPickerCatalog } from "@/server/picker-catalog";
import { listEntries } from "@/server/time-entries";

export const metadata: Metadata = { title: "Timesheet" };

export default async function Page({ searchParams }: { searchParams: Promise<{ week?: string | string[] }> }) {
  const ctx = await getContext();
  const fmt = createFormatter(displayPrefs(ctx.user));
  const { timeZone } = fmt;
  const { week } = await searchParams;
  const { date } = parseCalendarParams({ date: week }, { now: new Date(), timeZone });
  const dates = visibleDates("week", date, fmt.weekStartsOn);
  const range = `${fmt.date(dates[0]!)} – ${fmt.date(dates[6]!, { year: true })}`;
  const catalog = await loadPickerCatalog(ctx);
  return (
    <PageContainer>
      <PageHeader title="Timesheet" />
      <WeekPicker date={date} range={range} />
      <PickerCatalogProvider {...catalog}>
        <Sheet dates={dates} timeZone={timeZone} />
      </PickerCatalogProvider>
    </PageContainer>
  );
}

/** One person's week: the caller's own unless `userId` names someone else (CLK-29). listEntries refuses that to members. */
async function Sheet({ userId, dates, timeZone }: { userId?: string; dates: string[]; timeZone: string }) {
  const entries = await listEntries({ from: startOfLocalDay(dates[0]!, timeZone), to: startOfLocalDay(addDays(dates[dates.length - 1]!, 1), timeZone), userId });
  if (!entries.ok) throw new Error(`timesheet entries: ${entries.error}`);
  return <TimesheetGrid key={dates[0]} dates={dates} rows={buildSheet(entries.value, dates, timeZone)} />;
}
