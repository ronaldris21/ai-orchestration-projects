import { loadEntryPage } from "@/app/(app)/tracker/entry-list-actions";
import { addDays, localDate, startOfLocalDay, startOfWeekDate, type WeekStart } from "@/lib/time";
import { getContext } from "@/server/context";
import { listEntries } from "@/server/time-entries";
import { EntryListView } from "./entry-list-view";

const WEEK_STARTS_ON: WeekStart = 1;

export async function EntryList() {
  const { user } = await getContext();
  const now = new Date();
  const nextWeek = addDays(startOfWeekDate(localDate(now, user.timezone), WEEK_STARTS_ON), 7);
  const page = await loadEntryPage(nextWeek);
  return (
    <EntryListView
      firstPage={page.entries}
      oldestLoaded={page.from}
      isNewUser={page.entries.length === 0 && !(await hasEntriesInYearBefore(page.from, user.timezone))}
      loadOlder={loadEntryPage}
      now={now}
      timeZone={user.timezone}
      weekStartsOn={WEEK_STARTS_ON}
    />
  );
}

async function hasEntriesInYearBefore(date: string, timeZone: string): Promise<boolean> {
  const result = await listEntries({ from: startOfLocalDay(addDays(date, -365), timeZone), to: startOfLocalDay(date, timeZone) });
  return result.ok && result.value.length > 0;
}
