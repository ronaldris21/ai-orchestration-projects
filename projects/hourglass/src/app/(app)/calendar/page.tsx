import type { Metadata } from "next";
import { CalendarView } from "@/components/calendar/calendar-view";
import { PickerCatalogProvider } from "@/components/tracker/picker-catalog";
import { parseCalendarParams, visibleDates } from "@/lib/calendar/nav";
import { parseSlot } from "@/lib/calendar/zoom";
import { addDays, DEFAULT_WEEK_STARTS_ON, startOfLocalDay } from "@/lib/time";
import { listCalendarEntries } from "@/server/calendar-entries";
import { getContext } from "@/server/context";
import { loadPickerCatalog } from "@/server/picker-catalog";

export const metadata: Metadata = { title: "Calendar" };

type SearchParams = Record<string, string | string[] | undefined>;

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await getContext();
  const timeZone = ctx.user.timezone;
  const now = new Date();
  const params = await searchParams;
  const { view, date } = parseCalendarParams(params, { now, timeZone });
  const dates = visibleDates(view, date, DEFAULT_WEEK_STARTS_ON);
  const range = { from: startOfLocalDay(dates[0]!, timeZone), to: startOfLocalDay(addDays(dates[dates.length - 1]!, 1), timeZone) };
  const [entries, catalog] = await Promise.all([listCalendarEntries(range), loadPickerCatalog(ctx)]);
  if (!entries.ok) throw new Error(`calendar entries: ${entries.error}`);
  // The page fills the window: the grid takes what the toolbar leaves and is the only thing that scrolls.
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-3 md:p-4">
      <PickerCatalogProvider {...catalog}>
        <CalendarView entries={entries.value} view={view} date={date} dates={dates} now={now} timeZone={timeZone} weekStartsOn={DEFAULT_WEEK_STARTS_ON} slot={parseSlot(params.slot)} />
      </PickerCatalogProvider>
    </div>
  );
}
