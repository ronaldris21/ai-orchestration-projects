import Link from "next/link";
import { calendarHref, formatCivil } from "@/lib/calendar/nav";
import { useFormat } from "@/lib/format/provider";
import { cn } from "@/lib/utils";

type Props = { date: string; column: number; linked: boolean; today: boolean; total: number };

/** "Mon, Mar 9" over that day's total, stuck to the top of the grid. In the week view it opens the day. */
export function DayHeader({ date, column, linked, today, total }: Props) {
  const fmt = useFormat();
  const name = `${formatCivil(date, "EEE")}, ${fmt.axisDate(date)}`;
  const nameClass = cn("flex self-start rounded-sm px-1 py-1 text-sm leading-5 font-semibold whitespace-nowrap tabular-nums max-sm:text-xs", today && "text-primary");
  return (
    <div
      data-testid="calendar-day-header"
      data-ux="day-header"
      data-date={date}
      aria-current={today ? "date" : undefined}
      className={cn("sticky top-0 z-20 flex h-14 min-w-0 flex-col justify-center border-r border-b border-r-border bg-card px-1 last:border-r-0", today && "border-t-2 border-t-primary")}
      style={{ gridRow: 1, gridColumn: column }}
    >
      {linked ? (
        <Link href={calendarHref("day", date)} aria-label={`${name}: show ${formatCivil(date, "EEEE, MMMM d")}`} className={cn(nameClass, "outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring")}>
          {name}
        </Link>
      ) : (
        <p className={nameClass}>{name}</p>
      )}
      <p className="px-1 text-xs text-muted-foreground">
        <span className="sr-only">Total </span>
        <span data-testid="calendar-day-total" className={cn("tabular-nums", total > 0 && "font-semibold text-foreground")}>
          {fmt.duration(total)}
        </span>
      </p>
    </div>
  );
}
