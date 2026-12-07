import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { EntryList } from "@/components/tracker/entry-list";
import { TimerBar } from "@/components/tracker/timer-bar";
import { getContext } from "@/server/context";
import { getTimerAction } from "./actions";

export const metadata: Metadata = { title: "Time tracker" };

export default async function Page() {
  const ctx = await getContext();
  const snapshot = await getTimerAction();
  return (
    <PageContainer>
      <PageHeader title="Time tracker" />
      <TimerBar initial={snapshot} timeZone={ctx.user.timezone} userId={ctx.user.id} />
      <EntryList />
    </PageContainer>
  );
}
