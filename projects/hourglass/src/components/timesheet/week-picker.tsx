"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { shiftDate } from "@/lib/calendar/nav";
import { isCivilDate } from "@/lib/reports/summary-url";
import { timesheetHref } from "@/lib/timesheet/sheet";
import { cn } from "@/lib/utils";

type Props = { date: string; range: string; memberId?: string };

/** Previous, next and this week, the week shown, and a date field that jumps to any week. The URL is the state. */
export function WeekPicker({ date, range, memberId }: Props) {
  const router = useRouter();
  const weekHref = (day?: string) => timesheetHref(day, memberId);
  const [field, setField] = useState({ week: date, text: date });
  // The field follows the week shown but stays mounted, so typing in it is not cut off by the navigation it causes.
  if (field.week !== date) setField({ week: date, text: date });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex items-center gap-1">
        <Link href={weekHref(shiftDate("week", date, -1))} aria-label="Previous week" title="Previous week" className={cn(buttonVariants({ variant: "outline", size: "icon" }))}>
          <ChevronLeft />
        </Link>
        <Link href={weekHref(shiftDate("week", date, 1))} aria-label="Next week" title="Next week" className={cn(buttonVariants({ variant: "outline", size: "icon" }))}>
          <ChevronRight />
        </Link>
        <Link href={weekHref()} className={cn(buttonVariants({ variant: "outline" }))}>
          This week
        </Link>
      </div>
      <p data-testid="timesheet-range" aria-live="polite" className="min-w-0 text-base font-semibold tabular-nums">
        {range}
      </p>
      <Input
        type="date"
        aria-label="Go to the week of"
        value={field.text}
        className="ml-auto w-40"
        onChange={(e) => {
          setField({ week: date, text: e.target.value });
          if (isCivilDate(e.target.value)) router.push(weekHref(e.target.value));
        }}
      />
    </div>
  );
}
