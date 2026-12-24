import { monthWeeks } from "@/lib/calendar/picker";
import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";
import { cn } from "@/lib/utils";
import { noon, WEEKDAY, WEEKDAY_LONG } from "./labels";

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** A Monday: the column headers are read off the week that holds it. */
const ANY_MONDAY = "2026-01-05";

type Props = {
  month: string;
  weekStartsOn: WeekStart;
  today: string;
  /** The one day in the tab order. */
  focus: string;
  isSelected: (date: string) => boolean;
  /** A click in Week view picks the whole week, so hovering lights the whole row. */
  wholeWeek: boolean;
  onPick: (date: string) => void;
  onKey: (e: React.KeyboardEvent, date: string) => void;
};

function Weekdays({ weekStartsOn }: { weekStartsOn: WeekStart }) {
  const first = startOfWeekDate(ANY_MONDAY, weekStartsOn);
  return (
    <div role="row" className="grid grid-cols-7">
      {Array.from({ length: 7 }, (_, i) => WEEKDAY.format(noon(addDays(first, i)))).map((day) => (
        <span key={day} role="columnheader" aria-label={day} className="flex h-6 w-8 items-center justify-center text-xs text-muted-foreground">
          {day.slice(0, 2)}
        </span>
      ))}
    </div>
  );
}

function Day({ date, today, focus, selected, onPick, onKey }: { date: string; selected: boolean } & Pick<Props, "today" | "focus" | "onPick" | "onKey">) {
  return (
    <div role="gridcell" aria-selected={selected} className={cn("flex", selected && "bg-accent first:rounded-l-md last:rounded-r-md")}>
      <button
        type="button"
        data-date={date}
        tabIndex={date === focus ? 0 : -1}
        aria-label={WEEKDAY_LONG.format(noon(date))}
        aria-current={date === today ? "date" : undefined}
        onClick={() => onPick(date)}
        onKeyDown={(e) => onKey(e, date)}
        className={cn(
          "size-8 rounded-md text-sm tabular-nums outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
          selected && "font-semibold text-accent-foreground",
          date === today && "border border-primary font-semibold",
        )}
      >
        {Number(date.slice(8))}
      </button>
    </div>
  );
}

export function MonthGrid({ month, weekStartsOn, isSelected, wholeWeek, ...day }: Props) {
  const name = MONTH.format(noon(`${month}-01`));
  return (
    <div role="grid" aria-label={name} className="flex flex-col">
      <Weekdays weekStartsOn={weekStartsOn} />
      {monthWeeks(month, weekStartsOn).map((week, i) => (
        <div key={i} role="row" className={cn("grid grid-cols-7 rounded-md", wholeWeek && "hover:bg-muted")}>
          {week.map((date, j) =>
            date ? <Day key={date} date={date} selected={isSelected(date)} {...day} /> : <div key={j} role="gridcell" className="size-8" />,
          )}
        </div>
      ))}
    </div>
  );
}
