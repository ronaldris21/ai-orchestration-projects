"use client"

import * as React from "react"
import { cn } from "cn"
import {
  DayPicker,
  getDefaultClassNames,
  type DayButton,
  type Locale,
} from "react-day-picker"

import { Button, buttonVariants } from "@/components/ui/button"
import { ChevronLeftIcon, ChevronRightIcon, ChevronDownIcon } from "lucide-react"

type DefaultNames = ReturnType<typeof getDefaultClassNames>
type PickerProps = React.ComponentProps<typeof DayPicker>

/** The classes of everything around the days: months, navigation and caption. */
function chromeClassNames(d: DefaultNames, buttonVariant: React.ComponentProps<typeof Button>["variant"], captionLayout: PickerProps["captionLayout"]) {
  return {
    root: cn("w-fit", d.root),
    months: cn(
      "relative flex flex-col gap-4 md:flex-row",
      d.months
    ),
    month: cn("flex w-full flex-col gap-4", d.month),
    nav: cn(
      "absolute inset-x-0 top-0 flex w-full items-center justify-between gap-1",
      d.nav
    ),
    button_previous: cn(
      buttonVariants({ variant: buttonVariant }),
      "size-(--cell-size) p-0 select-none aria-disabled:opacity-50",
      d.button_previous
    ),
    button_next: cn(
      buttonVariants({ variant: buttonVariant }),
      "size-(--cell-size) p-0 select-none aria-disabled:opacity-50",
      d.button_next
    ),
    month_caption: cn(
      "flex h-(--cell-size) w-full items-center justify-center px-(--cell-size)",
      d.month_caption
    ),
    dropdowns: cn(
      "flex h-(--cell-size) w-full items-center justify-center gap-1.5 text-sm font-medium",
      d.dropdowns
    ),
    dropdown_root: cn(
      "relative rounded-(--cell-radius)",
      d.dropdown_root
    ),
    dropdown: cn(
      "absolute inset-0 bg-popover opacity-0",
      d.dropdown
    ),
    caption_label: cn(
      "font-medium select-none",
      captionLayout === "label"
        ? "text-sm"
        : "flex items-center gap-1 rounded-(--cell-radius) text-sm [&>svg]:size-3.5 [&>svg]:text-muted-foreground",
      d.caption_label
    ),
  }
}

/** The classes of the day grid. */
function gridClassNames(d: DefaultNames, showWeekNumber: boolean | undefined) {
  return {
    month_grid: cn("w-full border-collapse", d.month_grid),
    weekdays: cn("flex", d.weekdays),
    weekday: cn(
      "flex-1 rounded-(--cell-radius) text-xs font-normal text-muted-foreground select-none",
      d.weekday
    ),
    week: cn("mt-2 flex w-full", d.week),
    week_number_header: cn(
      "w-(--cell-size) select-none",
      d.week_number_header
    ),
    week_number: cn(
      "text-xs text-muted-foreground select-none",
      d.week_number
    ),
    day: cn(
      "group/day relative aspect-square h-full w-full rounded-(--cell-radius) p-0 text-center select-none [&:last-child[data-selected=true]_button]:rounded-r-(--cell-radius)",
      showWeekNumber
        ? "[&:nth-child(2)[data-selected=true]_button]:rounded-l-(--cell-radius)"
        : "[&:first-child[data-selected=true]_button]:rounded-l-(--cell-radius)",
      d.day
    ),
    range_start: cn(
      "relative isolate z-0 rounded-l-(--cell-radius) bg-accent after:absolute after:inset-y-0 after:right-0 after:w-4 after:bg-accent",
      d.range_start
    ),
    range_middle: cn("rounded-none", d.range_middle),
    range_end: cn(
      "relative isolate z-0 rounded-r-(--cell-radius) bg-accent after:absolute after:inset-y-0 after:left-0 after:w-4 after:bg-accent",
      d.range_end
    ),
    today: cn(
      "rounded-(--cell-radius) bg-muted text-foreground data-[selected=true]:rounded-none",
      d.today
    ),
    outside: cn(
      "text-muted-foreground aria-selected:text-muted-foreground",
      d.outside
    ),
    disabled: cn(
      "text-muted-foreground opacity-50",
      d.disabled
    ),
    hidden: cn("invisible", d.hidden),
  }
}

function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  captionLayout = "label",
  buttonVariant = "ghost",
  locale,
  formatters,
  components,
  ...props
}: React.ComponentProps<typeof DayPicker> & {
  buttonVariant?: React.ComponentProps<typeof Button>["variant"]
}) {
  const defaultClassNames = getDefaultClassNames()

  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn(
        "group/calendar bg-background p-2 [--cell-radius:var(--radius-md)] [--cell-size:--spacing(7)] in-data-[slot=card-content]:bg-transparent in-data-[slot=popover-content]:bg-transparent",
        String.raw`rtl:**:[.rdp-button\_next>svg]:rotate-180`,
        String.raw`rtl:**:[.rdp-button\_previous>svg]:rotate-180`,
        className
      )}
      captionLayout={captionLayout}
      locale={locale}
      formatters={{
        formatMonthDropdown: (date) =>
          date.toLocaleString(locale?.code, { month: "short" }),
        ...formatters,
      }}
      classNames={{
        ...chromeClassNames(defaultClassNames, buttonVariant, captionLayout),
        ...gridClassNames(defaultClassNames, props.showWeekNumber),
        ...classNames,
      }}
      components={{ ...PARTS, ...components }}
      {...props}
    />
  )
}

// Defined once, outside the component: parts created during render are new types each time, so React would remount every
// day on a parent's re-render and drop the focused one.
const PARTS: React.ComponentProps<typeof DayPicker>["components"] = {
  Root: ({ className, rootRef, ...props }) => <div data-slot="calendar" ref={rootRef} className={cn(className)} {...props} />,
  Chevron: ({ className, orientation, ...props }) => {
    const Icon = orientation === "left" ? ChevronLeftIcon : orientation === "right" ? ChevronRightIcon : ChevronDownIcon
    return <Icon className={cn("size-4", className)} {...props} />
  },
  DayButton: (props) => <CalendarDayButton {...props} />,
  WeekNumber: ({ children, ...props }) => (
    <td {...props}>
      <div className="flex size-(--cell-size) items-center justify-center text-center">{children}</div>
    </td>
  ),
}

function CalendarDayButton({
  className,
  day,
  modifiers,
  locale,
  ...props
}: React.ComponentProps<typeof DayButton> & { locale?: Partial<Locale> }) {
  const defaultClassNames = getDefaultClassNames()

  const ref = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => {
    if (modifiers.focused) ref.current?.focus()
  }, [modifiers.focused])

  return (
    <Button
      ref={ref}
      variant="ghost"
      size="icon"
      data-day={day.date.toLocaleDateString(locale?.code)}
      data-selected-single={
        modifiers.selected &&
        !modifiers.range_start &&
        !modifiers.range_end &&
        !modifiers.range_middle
      }
      data-range-start={modifiers.range_start}
      data-range-end={modifiers.range_end}
      data-range-middle={modifiers.range_middle}
      className={cn(
        "relative isolate z-10 flex aspect-square size-auto w-full min-w-(--cell-size) flex-col gap-1 border-0 leading-none font-normal group-data-[focused=true]/day:relative group-data-[focused=true]/day:z-10 group-data-[focused=true]/day:ring-2 group-data-[focused=true]/day:ring-ring data-[range-end=true]:rounded-(--cell-radius) data-[range-end=true]:rounded-r-(--cell-radius) data-[range-end=true]:bg-primary data-[range-end=true]:text-primary-foreground data-[range-middle=true]:rounded-none data-[range-middle=true]:bg-accent data-[range-middle=true]:text-accent-foreground data-[range-start=true]:rounded-(--cell-radius) data-[range-start=true]:rounded-l-(--cell-radius) data-[range-start=true]:bg-primary data-[range-start=true]:text-primary-foreground data-[selected-single=true]:bg-primary data-[selected-single=true]:text-primary-foreground dark:hover:text-foreground [&>span]:text-xs",
        defaultClassNames.day,
        className
      )}
      {...props}
    />
  )
}

export { Calendar, CalendarDayButton }
