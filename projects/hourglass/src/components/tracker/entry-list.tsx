import { loadEntryPage } from "@/app/(app)/tracker/entry-list-actions";
import { weekStartsOn } from "@/lib/format";
import { addDays, localDate, startOfWeekDate } from "@/lib/time";
import { getContext } from "@/server/context";
import { EntryListView } from "./entry-list-view";

export async function EntryList() {
  const { user } = await getContext();
  const now = new Date();
  const nextWeek = addDays(startOfWeekDate(localDate(now, user.timezone), weekStartsOn(user.prefs.weekStart)), 7);
  const page = await loadEntryPage(nextWeek);
  if (!page.ok) throw new Error(`entry list: ${page.error}`);
  return <EntryListView firstPage={page.value} loadOlder={loadEntryPage} now={now} />;
}
