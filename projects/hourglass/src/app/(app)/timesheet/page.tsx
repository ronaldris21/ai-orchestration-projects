import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { TeammatePicker } from "@/components/timesheet/teammate-picker";
import { TimesheetGrid } from "@/components/timesheet/timesheet-grid";
import { WeekPicker } from "@/components/timesheet/week-picker";
import { PickerCatalogProvider } from "@/components/tracker/picker-catalog";
import { createFormatter, displayPrefs } from "@/lib/format";
import { FormatProvider } from "@/lib/format/provider";
import { localDate } from "@/lib/time";
import { buildSheet } from "@/lib/timesheet/sheet";
import { getContext } from "@/server/context";
import { loadPickerCatalog } from "@/server/picker-catalog";
import { readTimesheet } from "@/server/timesheet";

export const metadata: Metadata = { title: "Timesheet" };

export default async function Page({ searchParams }: { searchParams: Promise<{ week?: string | string[]; member?: string | string[] }> }) {
  const ctx = await getContext();
  const view = await readTimesheet(await searchParams);
  if (!view) notFound();
  const { teammate, teammates, timeZone, date, dates } = view;
  const prefs = displayPrefs(ctx.user);
  const fmt = createFormatter(prefs);
  const range = `${fmt.date(dates[0]!)} – ${fmt.date(dates[6]!, { year: true })}`;
  const memberId = teammate?.userId;
  const catalog = await loadPickerCatalog(ctx);
  return (
    <PageContainer>
      <PageHeader title="Timesheet" actions={teammates && <TeammatePicker teammates={teammates} selected={memberId} week={date} />} />
      {teammate && (
        <p data-testid="timesheet-teammate" className="rounded-md border bg-muted px-3 py-2 text-sm">
          You are editing <span className="font-semibold">{teammate.name}</span>&rsquo;s timesheet.
          {timeZone !== prefs.timeZone && ` Days and times are in their time zone (${timeZone}).`}
        </p>
      )}
      <WeekPicker from={dates[0]!} today={localDate(new Date(), timeZone)} range={range} memberId={memberId} />
      <PickerCatalogProvider {...catalog}>
        {/* The overlap question gives times in the zone that splits the days. */}
        <FormatProvider prefs={{ ...prefs, timeZone }}>
          <TimesheetGrid key={`${memberId} ${dates[0]}`} memberId={memberId} dates={dates} rows={buildSheet(view.entries, dates, timeZone)} />
        </FormatProvider>
      </PickerCatalogProvider>
    </PageContainer>
  );
}
