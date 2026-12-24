"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ID_FILTERS, isFiltered, NO_FILTERS, NONE, type IdFilter, type ReportFilterOptions, type ReportFilterState } from "@/lib/reports/filters";

const NAMES: Record<IdFilter, { label: string; none: string }> = {
  team: { label: "Team", none: "(Nobody)" },
  client: { label: "Client", none: "(No client)" },
  project: { label: "Project", none: "(No project)" },
  tag: { label: "Tag", none: "(No tag)" },
};

/** How many values are filtering the report. */
export function countFilters(filters: ReportFilterState): number {
  return ID_FILTERS.reduce((n, key) => n + filters[key].length, 0) + (filters.billable === null ? 0 : 1) + (filters.description ? 1 : 0);
}

type Chip = { key: string; text: string; without: ReportFilterState };

function chips(filters: ReportFilterState, options: ReportFilterOptions): Chip[] {
  const ids = ID_FILTERS.flatMap((key) =>
    filters[key].map((id) => ({
      key: `${key}:${id}`,
      text: `${NAMES[key].label}: ${id === NONE ? NAMES[key].none : (options[key]?.find((o) => o.id === id)?.name ?? "unknown")}`,
      without: { ...filters, [key]: filters[key].filter((other) => other !== id) },
    })),
  );
  if (filters.billable !== null) ids.push({ key: "billable", text: filters.billable ? "Billable only" : "Non-billable only", without: { ...filters, billable: null } });
  if (filters.description) ids.push({ key: "description", text: `Description: “${filters.description}”`, without: { ...filters, description: "" } });
  return ids;
}

type Props = { filters: ReportFilterState; options: ReportFilterOptions; onChange: (filters: ReportFilterState) => void };

/** What the report is filtered by: each value can be removed, or all at once. */
export function ActiveFilters({ filters, options, onChange }: Props) {
  if (!isFiltered(filters)) return null;
  return (
    <div data-testid="active-filters" className="flex flex-wrap items-center gap-2">
      <ul aria-label="Active filters" className="contents">
        {chips(filters, options).map((chip) => (
          <li key={chip.key} className="flex max-w-full">
            <button
              type="button"
              aria-label={`Remove filter ${chip.text}`}
              title={`Remove filter ${chip.text}`}
              onClick={() => onChange(chip.without)}
              className="inline-flex h-7 max-w-full min-w-0 items-center gap-1 rounded-full bg-accent pr-2 pl-3 text-xs font-medium text-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <span className="truncate">{chip.text}</span>
              <X aria-hidden className="size-3.5 shrink-0" />
            </button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="ghost" size="sm" onClick={() => onChange(NO_FILTERS)}>
        Clear filters
      </Button>
    </div>
  );
}
