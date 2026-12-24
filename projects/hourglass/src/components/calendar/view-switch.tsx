"use client";

import { VIEWS, type CalendarView } from "@/lib/calendar/nav";
import { cn } from "@/lib/utils";

const VIEW_LABEL: Record<CalendarView, string> = { week: "Week", day: "Day" };

export function ViewSwitch({ view, onChange }: { view: CalendarView; onChange: (view: CalendarView) => void }) {
  return (
    <div role="group" aria-label="View" className="flex h-9 shrink-0 items-center rounded-md border border-input bg-card p-1">
      {VIEWS.map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === view}
          onClick={() => v !== view && onChange(v)}
          className={cn(
            "inline-flex h-full min-w-6 items-center rounded-sm px-2 text-sm font-medium outline-none transition-colors duration-(--duration-fast) focus-visible:ring-2 focus-visible:ring-ring sm:px-3",
            v === view ? "bg-accent text-accent-foreground ring-1 ring-input" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
          )}
        >
          {VIEW_LABEL[v]}
        </button>
      ))}
    </div>
  );
}
