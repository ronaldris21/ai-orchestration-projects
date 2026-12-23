"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { shiftDate } from "@/lib/calendar/nav";
import { isCivilDate } from "@/lib/reports/summary-url";

const weekHref = (date: string) => `/timesheet?week=${date}`;

/** Previous, next and this week, the week shown, and a date field that jumps to any week. The URL is the state. */
export function WeekPicker({ date, range }: { date: string; range: string }) {
  const router = useRouter();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex items-center gap-1">
        <Link href={weekHref(shiftDate("week", date, -1))} aria-label="Previous week" title="Previous week" className={buttonVariants({ variant: "outline", size: "icon" })}>
          <ChevronLeft />
        </Link>
        <Link href={weekHref(shiftDate("week", date, 1))} aria-label="Next week" title="Next week" className={buttonVariants({ variant: "outline", size: "icon" })}>
          <ChevronRight />
        </Link>
        <Link href="/timesheet" className={buttonVariants({ variant: "outline" })}>
          This week
        </Link>
      </div>
      <p data-testid="timesheet-range" aria-live="polite" className="min-w-0 text-base font-semibold tabular-nums">
        {range}
      </p>
      <Input key={date} type="date" aria-label="Go to the week of" defaultValue={date} className="ml-auto w-40" onChange={(e) => isCivilDate(e.target.value) && router.push(weekHref(e.target.value))} />
    </div>
  );
}
