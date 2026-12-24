import { Plus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { calendarHref } from "@/lib/calendar/nav";
import { useFormat } from "@/lib/format/provider";
import { cn } from "@/lib/utils";
import { noon, WEEKDAY, WEEKDAY_LONG } from "./labels";

type Props = { date: string; column: number; linked: boolean; today: boolean; last: boolean; total: number; onAdd: (date: string) => void };

function DayName({ date, linked, today }: { date: string; linked: boolean; today: boolean }) {
  const weekday = WEEKDAY.format(noon(date));
  const day = Number(date.slice(8));
  const name = (
    <>
      <span className="text-muted-foreground">{weekday}</span>{" "}
      <span className={cn("font-semibold tabular-nums", today && "rounded-full bg-primary px-1 text-primary-foreground sm:px-2")}>{day}</span>
    </>
  );
  if (!linked) return <p className="flex items-center gap-1 text-sm">{name}</p>;
  const long = WEEKDAY_LONG.format(noon(date));
  return (
    <Link
      href={calendarHref("day", date)}
      // The visible "Mon 9" opens the name (WCAG 2.5.3).
      aria-label={`${weekday} ${day}, show ${long}`}
      className="-mx-1 flex min-h-6 items-center gap-1 self-start rounded-sm px-1 text-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {name}
    </Link>
  );
}

/** A day's sticky header: its name (a link to the Day view in the week), its total, and a button to add time on it. */
export function DayHeader({ date, column, linked, today, last, total, onAdd }: Props) {
  const fmt = useFormat();
  return (
    <div
      data-testid="calendar-day-header"
      data-ux="day-header"
      data-date={date}
      aria-current={today ? "date" : undefined}
      style={{ gridColumn: column, gridRow: 1 }}
      className={cn("sticky top-0 z-20 flex h-14 snap-start items-center gap-1 border-b bg-card px-1 sm:px-2", !last && "border-r", today && "shadow-[inset_0_2px_0_var(--primary)]")}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <DayName date={date} linked={linked} today={today} />
        <p className="text-xs text-muted-foreground">
          <span className="sr-only">Total </span>
          <span data-testid="calendar-day-total" className={cn("tabular-nums", total > 0 && "font-semibold text-foreground")}>
            {fmt.duration(total)}
          </span>
        </p>
      </div>
      <Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={`Add entry on ${WEEKDAY_LONG.format(noon(date))}`} title="Add entry" onClick={() => onAdd(date)}>
        <Plus />
      </Button>
    </div>
  );
}
