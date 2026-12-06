// The tracker's entry list (CLK-8): the current and previous week on first load, older weeks two at a time.
import { loadEntryPage } from "@/app/(app)/tracker/entry-list-actions";
import { addDays, localDate, startOfLocalDay, startOfWeekDate, type WeekStart } from "@/lib/time";
import { getContext } from "@/server/context";
import { listEntries } from "@/server/time-entries";
import { EntryListView } from "./entry-list-view";

/** Monday until CLK-19 adds the user's week start. */
const WEEK_STARTS_ON: WeekStart = 1;

export async function EntryList() {
  const { user } = await getContext();
  const now = new Date();
  const nextWeek = addDays(startOfWeekDate(localDate(now, user.timezone), WEEK_STARTS_ON), 7);
  const page = await loadEntryPage(nextWeek);
  return (
    <EntryListView
      entries={page.entries}
      oldestLoaded={page.from}
      showLoadMore={page.entries.length > 0 || (await hasEntriesInYearBefore(page.from, user.timezone))}
      loadOlder={loadEntryPage}
      now={now}
      timeZone={user.timezone}
      weekStartsOn={WEEK_STARTS_ON}
    />
  );
}

/** Tells a brand-new user (empty state) apart from one who took two weeks off (offer "Load more"). */
async function hasEntriesInYearBefore(date: string, timeZone: string): Promise<boolean> {
  const result = await listEntries({ from: startOfLocalDay(addDays(date, -365), timeZone), to: startOfLocalDay(date, timeZone) });
  return result.ok && result.value.length > 0;
}
