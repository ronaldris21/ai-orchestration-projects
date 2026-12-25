"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import { isCivilDate } from "@/lib/reports/summary-url";
import { addDays, startOfWeekDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { DateField } from "./date-field";

/**
 * How another week is shown: `href` makes the arrows links, `go` makes them buttons. `first` is the week's first day;
 * `href("")` asks for the link that names no date, which "This week" takes so that it stays right after midnight.
 */
export type WeekNav = { href: (first: string) => string } | { go: (first: string) => void };

type Props = {
  /** The first day of the week shown. */
  from: string;
  today: string;
  /** The week shown, in words: the field shows it and is named by it. */
  label: string;
  /** The label of the typed date field. */
  typedLabel?: string;
  nav: WeekNav;
};

const ARROWS = [
  { name: "Previous week", days: -7, Icon: ChevronLeft },
  { name: "Next week", days: 7, Icon: ChevronRight },
];
const ARROW = "size-9 first:rounded-r-none last:-ml-px last:rounded-l-none";

/** The previous or the next week: a link or a button, and a disabled one past the last date there is. */
function Arrow({ from, nav, name, days, Icon }: { from: string; nav: WeekNav } & (typeof ARROWS)[number]) {
  const first = addDays(from, days);
  if ("href" in nav && isCivilDate(first)) {
    return (
      <Link href={nav.href(first)} aria-label={name} title={name} className={cn(buttonVariants({ variant: "outline", size: "icon" }), ARROW)}>
        <Icon />
      </Link>
    );
  }
  return (
    <Button variant="outline" size="icon" className={ARROW} aria-label={name} disabled={!isCivilDate(first)} onClick={() => "go" in nav && nav.go(first)}>
      <Icon />
    </Button>
  );
}

/** The date control for a whole week, with previous and next beside it. */
export function WeekField({ from, today, label, typedLabel = "Go to date", nav }: Props) {
  const router = useRouter();
  const fmt = useFormat();
  const to = addDays(from, 6);
  const thisWeek = startOfWeekDate(today, fmt.weekStartsOn);
  const goTo = (first: string) => ("go" in nav ? nav.go(first) : router.push(nav.href(first)));
  /** The week that holds `day`; its first day, or `day` itself where that would fall before the first date there is. */
  const weekOf = (day: string) => {
    const first = startOfWeekDate(day, fmt.weekStartsOn);
    goTo(isCivilDate(first) ? first : day);
  };
  // Two text nodes, split before ", yyyy": the browser shapes each on its own, and the pictures have this split.
  const [start, ...year] = label.split(/(?=, \d{4}$)/);

  return (
    <div role="group" aria-label="Week" className="flex min-w-0 basis-full items-center gap-2 md:basis-auto">
      <DateField
        label={`Select dates: ${label}`}
        className="md:min-w-56"
        iconsOnPhone
        presets={[
          { name: "This week", pressed: from === thisWeek, onPick: () => ("go" in nav ? nav.go(thisWeek) : router.push(nav.href(""))) },
          { name: "Last week", pressed: from === addDays(thisWeek, -7), onPick: () => goTo(addDays(thisWeek, -7)) },
        ]}
        months={{ isSelected: (day) => day >= from && day <= to, anchor: from, today, weekStartsOn: fmt.weekStartsOn, wholeWeek: true }}
        onPickDay={(day) => {
          weekOf(day);
          return true;
        }}
        typed={{ labels: [typedLabel], values: [from], onApply: ([day]) => weekOf(day!) }}
      >
        <span data-testid="week-label" className="truncate tabular-nums">
          {start}
          {year}
        </span>
      </DateField>
      {/* What a button holds is not read as a live region, so another week is said from here. */}
      <p aria-live="polite" className="sr-only">
        {label}
      </p>
      <div className="flex shrink-0">
        {ARROWS.map((arrow) => (
          <Arrow key={arrow.name} from={from} nav={nav} {...arrow} />
        ))}
      </div>
    </div>
  );
}
