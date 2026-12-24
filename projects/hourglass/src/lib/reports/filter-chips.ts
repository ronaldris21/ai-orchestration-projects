import { ID_FILTERS, NONE, type IdFilter, type ReportFilterOptions, type ReportFilterState } from "./filters";

export type FilterChip = { key: string; text: string; without: ReportFilterState };

const LABELS: Record<IdFilter, string> = { team: "Team", client: "Client", project: "Project", tag: "Tag" };

/** Every filter that is on, in words, each with the filters that would remain without it. */
export function activeFilters(filters: ReportFilterState, options: ReportFilterOptions): FilterChip[] {
  const chips: FilterChip[] = ID_FILTERS.flatMap((kind) =>
    filters[kind].map((id) => ({
      key: `${kind}:${id}`,
      text: `${LABELS[kind]}: ${id === NONE ? "none" : (options[kind]?.find((o) => o.id === id)?.name ?? "unknown")}`,
      without: { ...filters, [kind]: filters[kind].filter((other) => other !== id) },
    })),
  );
  if (filters.billable !== null) chips.push({ key: "billable", text: filters.billable ? "Billable only" : "Non-billable only", without: { ...filters, billable: null } });
  if (filters.description) chips.push({ key: "description", text: `Description: ${filters.description}`, without: { ...filters, description: "" } });
  return chips;
}
