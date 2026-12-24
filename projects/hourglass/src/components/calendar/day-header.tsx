import Link from "next/link";
import type { Share } from "@/lib/calendar/layout";
import { useFormat } from "@/lib/format/provider";
import { cn } from "@/lib/utils";
import { longDay } from "./day-column";
import type { CalendarDay } from "./types";

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });

type Props = {
  day: CalendarDay;
  today: boolean;
  /** The seconds a full tally bar stands for, the same for every day on screen. */
  scale: number;
  /** Where the day's name leads; none in Day view. */
  href: string | null;
};

export function DayHeader({ day, today, scale, href }: Props) {
  const fmt = useFormat();
  return (
    <div
      data-testid="calendar-day-header"
      data-ux="day-header"
      data-date={day.date}
      aria-current={today ? "date" : undefined}
      className={cn(
        "sticky top-0 z-20 flex h-16 snap-start flex-col justify-center gap-0.5 border-r border-b bg-card px-2 last:border-r-0",
        today && "bg-[color-mix(in_oklch,var(--card),var(--accent)_60%)] shadow-[inset_0_2px_0_var(--primary)]",
      )}
    >
      <DayName date={day.date} today={today} href={href} />
      <p className={cn("text-sm leading-5 font-semibold tabular-nums", day.total === 0 && "font-normal text-muted-foreground")}>
        <span className="sr-only">Total </span>
        <span data-testid="calendar-day-total">{fmt.duration(day.total)}</span>
      </p>
      <Tally shares={day.shares} scale={scale} />
    </div>
  );
}

/** The day's time by project color, its length on the week's scale. The total and the blocks say the same in text. */
function Tally({ shares, scale }: { shares: Share[]; scale: number }) {
  return (
    <div aria-hidden data-testid="calendar-tally" className="flex h-1 max-w-xs gap-px overflow-hidden rounded-full bg-muted">
      {shares.map((s) => (
        <span key={s.color ?? "none"} className={cn("h-full", !s.color && "bg-muted-foreground")} style={{ width: `${(s.seconds / scale) * 100}%`, backgroundColor: s.color ?? undefined }} />
      ))}
    </div>
  );
}

function DayName({ date, today, href }: { date: string; today: boolean; href: string | null }) {
  const weekday = WEEKDAY.format(new Date(`${date}T12:00:00Z`));
  const number = Number(date.slice(8));
  const name = (
    <>
      <span className="text-muted-foreground">{weekday}</span> <span className={cn("font-semibold tabular-nums", today && "rounded-full bg-primary px-1.5 text-primary-foreground")}>{number}</span>
    </>
  );
  if (!href) return <p className="text-sm leading-6">{name}</p>;
  return (
    <Link
      href={href}
      aria-label={`${weekday} ${number}: show ${longDay(date)}`}
      className="-mx-1 self-start rounded-sm px-1 text-sm leading-6 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {name}
    </Link>
  );
}
