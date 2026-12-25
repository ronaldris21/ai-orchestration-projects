import { loadEntriesSince, loadEntryPage } from "@/app/(app)/tracker/entry-list-actions";
import { getContext } from "@/server/context";
import { entryListEnd } from "@/server/entry-history";
import { EntryListView } from "./entry-list-view";

export async function EntryList() {
  const { user } = await getContext();
  const now = new Date();
  const page = await loadEntryPage(entryListEnd(user));
  if (!page.ok) throw new Error(`entry list: ${page.error}`);
  return <EntryListView firstPage={page.value} loadOlder={loadEntryPage} loadSince={loadEntriesSince} now={now} />;
}
