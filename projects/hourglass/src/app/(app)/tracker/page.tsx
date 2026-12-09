import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { EntryList } from "@/components/tracker/entry-list";
import { PickerCatalogProvider } from "@/components/tracker/picker-catalog";
import { TimerBar } from "@/components/tracker/timer-bar";
import { getContext } from "@/server/context";
import { loadPickerCatalog } from "@/server/picker-catalog";
import { getTimerAction } from "./actions";

export const metadata: Metadata = { title: "Time tracker" };

export default async function Page() {
  const ctx = await getContext();
  const [snapshot, catalog] = await Promise.all([getTimerAction(), loadPickerCatalog(ctx)]);
  return (
    <PageContainer>
      <PageHeader title="Time tracker" />
      <PickerCatalogProvider {...catalog}>
        <TimerBar initial={snapshot} timeZone={ctx.user.timezone} userId={ctx.user.id} />
        <EntryList />
      </PickerCatalogProvider>
    </PageContainer>
  );
}
