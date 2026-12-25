"use client";

import { WeekField } from "@/components/dates/week-field";
import { timesheetHref } from "@/lib/timesheet/sheet";

type Props = { from: string; today: string; range: string; memberId?: string };

/** The week shown and the way to another one, on the date control every page shares. The URL is the state. */
export function WeekPicker({ from, today, range, memberId }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <WeekField from={from} today={today} label={range} typedLabel="Go to the week of" nav={{ href: (first) => timesheetHref(first, memberId) }} />
    </div>
  );
}
