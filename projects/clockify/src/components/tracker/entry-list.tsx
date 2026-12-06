import { loadEntryPage } from "@/app/(app)/tracker/entry-list-actions";
import { addDays, localDate, startOfWeekDate, type WeekStart } from "@/lib/time";
import { getContext } from "@/server/context";
import { EntryListView } from "./entry-list-view";

const WEEK_STARTS_ON: WeekStart = 1;

export async function EntryList() {
  const { user } = await getContext();
  const now = new Date();
  const nextWeek = addDays(startOfWeekDate(localDate(now, user.timezone), WEEK_STARTS_ON), 7);
  const page = await loadEntryPage(nextWeek);
  if (!page.ok) throw new Error(`entry list: ${page.error}`);
  return <EntryListView firstPage={page.value} loadOlder={loadEntryPage} now={now} timeZone={user.timezone} weekStartsOn={WEEK_STARTS_ON} />;
}
