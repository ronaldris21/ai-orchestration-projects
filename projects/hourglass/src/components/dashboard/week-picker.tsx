"use client";

import { WeekField } from "@/components/dates/week-field";

type Props = { from: string; today: string; label: string };

/** The week shown and the way to another one, on the date control every page shares. The URL is the state. */
export function MyWeekPicker({ from, today, label }: Props) {
  return <WeekField from={from} today={today} label={label} typedLabel="Go to the week of" nav={{ href: (first) => (first ? `/dashboard?week=${first}` : "/dashboard") }} />;
}
