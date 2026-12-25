import type { Metadata } from "next";
import { MyWeekPicker } from "@/components/dashboard/week-picker";
import { WeekView } from "@/components/dashboard/week-view";
import { PageToolbar, ToolbarPage } from "@/components/layout/page";
import { createFormatter, displayPrefs } from "@/lib/format";
import { getContext } from "@/server/context";
import { getMyWeek } from "@/server/dashboard";

export const metadata: Metadata = { title: "My week" };

export default async function Page({ searchParams }: { searchParams: Promise<{ week?: string | string[] }> }) {
  const { user } = await getContext();
  const week = await getMyWeek(await searchParams);
  const fmt = createFormatter(displayPrefs(user));
  const from = week.days[0]!.date;
  const label = `${fmt.date(from)} – ${fmt.date(week.days.at(-1)!.date, { year: true })}`;
  return (
    <ToolbarPage>
      <PageToolbar title="My week">
        <MyWeekPicker from={from} today={week.today} label={label} />
      </PageToolbar>
      <WeekView week={week} fmt={fmt} />
      <p className="text-xs text-muted-foreground">A running timer isn&apos;t included until you stop it.</p>
    </ToolbarPage>
  );
}
