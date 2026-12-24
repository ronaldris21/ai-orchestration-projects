import { Plus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { calendarHref } from "@/lib/calendar/nav";
import type { Slot } from "@/lib/calendar/zoom";
import { formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
export const LONG_DAY = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
export const noon = (date: string) => new Date(`${date}T12:00:00Z`);

type Props = { index: number; date: string; slot: Slot; linked: boolean; today: boolean; total: number; onAdd: () => void };

function DayName({ date, slot, linked, today }: Pick<Props, "date" | "slot" | "linked" | "today">) {
  const weekday = WEEKDAY.format(noon(date));
  const day = Number(date.slice(8));
  const name = (
    <>
      <span className={today ? "text-primary" : "text-muted-foreground"}>{weekday}</span>{" "}
      <span className={cn("font-semibold tabular-nums", today && "rounded-full bg-primary px-2 text-primary-foreground @max-[44rem]:px-1")}>{day}</span>
    </>
  );
  const row = "flex h-6 items-center gap-1 self-start text-sm";
  if (!linked) return <p className={row}>{name}</p>;
  return (
    <Link
      href={calendarHref("day", date, slot)}
      // The name starts with the text on screen ("Tue 10"), so asking for it by sight works too.
      aria-label={`${weekday} ${day}, show ${LONG_DAY.format(noon(date))}`}
      className={cn(row, "-ml-1 rounded-sm px-1 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring")}
    >
      {name}
    </Link>
  );
}

/** A day's sticky header: its name (a link to Day view in a week), its total, and a button to add an entry. */
export function DayHeader({ index, date, slot, linked, today, total, onAdd }: Props) {
  return (
    <div
      data-testid="calendar-day-header"
      data-ux="day-header"
      data-date={date}
      aria-current={today ? "date" : undefined}
      className={cn("sticky top-0 z-20 row-start-1 flex h-14 min-w-0 scroll-ml-16 snap-start items-center gap-2 border-r border-b bg-card px-2 last:border-r-0 @max-[44rem]:gap-0 @max-[44rem]:px-1", today && "shadow-[inset_0_2px_0_var(--primary)]")}
      style={{ gridColumn: index + 2 }}
    >
      <div className="flex min-w-0 flex-col">
        <DayName date={date} slot={slot} linked={linked} today={today} />
        <p className="truncate text-xs text-muted-foreground">
          <span className="@max-[44rem]:sr-only">Total </span>
          <span data-testid="calendar-day-total" className={cn("font-semibold tabular-nums", total > 0 && "text-foreground")}>
            {formatDuration(total, "full")}
          </span>
        </p>
      </div>
      <Button type="button" variant="outline" size="icon" aria-label={`Add entry on ${LONG_DAY.format(noon(date))}`} title="Add entry" onClick={onAdd} className="shrink-0">
        <Plus />
      </Button>
    </div>
  );
}
