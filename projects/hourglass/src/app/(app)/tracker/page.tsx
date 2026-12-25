import type { Metadata } from "next";
import { cookies } from "next/headers";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { LongTimerNotice } from "@/components/long-timer/long-timer-notice";
import { EntryList } from "@/components/tracker/entry-list";
import { PickerCatalogProvider } from "@/components/tracker/picker-catalog";
import { TimerRunningProvider } from "@/components/tracker/timer-running";
import { TimerBar } from "@/components/tracker/timer-bar";
import { readStopIntent, STOP_INTENT_COOKIE } from "@/lib/stop-intent";
import { getContext } from "@/server/context";
import { loadPickerCatalog } from "@/server/picker-catalog";
import { getTimerAction } from "./actions";

export const metadata: Metadata = { title: "Time tracker" };

export default async function Page() {
  const ctx = await getContext();
  const [snapshot, catalog, jar] = await Promise.all([getTimerAction(), loadPickerCatalog(ctx), cookies()]);
  const stopping = readStopIntent(jar.get(STOP_INTENT_COOKIE)?.value);
  return (
    <PageContainer>
      <PageHeader title="Time tracker" />
      <PickerCatalogProvider {...catalog}>
        <TimerRunningProvider initial={snapshot.running !== null && snapshot.running.id !== stopping?.id}>
          <TimerBar initial={snapshot} stopping={stopping} timeZone={ctx.user.timezone} userId={ctx.user.id} />
          <LongTimerNotice initial={snapshot} />
          <EntryList />
        </TimerRunningProvider>
      </PickerCatalogProvider>
    </PageContainer>
  );
}
