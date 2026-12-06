import type { Metadata } from "next";
import { EntryList } from "@/components/tracker/entry-list";
import { TimerBar } from "@/components/tracker/timer-bar";
import { getContext } from "@/server/context";
import { getTimerAction } from "./actions";

export const metadata: Metadata = { title: "Time tracker" };

export default async function Page() {
  const ctx = await getContext();
  const snapshot = await getTimerAction();
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Time tracker</h1>
      <TimerBar initial={snapshot} timeZone={ctx.user.timezone} userId={ctx.user.id} />
      <EntryList />
    </div>
  );
}
