"use client";

import { ChevronDown, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { PickerPanel, type PanelRow } from "@/components/tracker/picker-panel";
import { ProjectDot } from "@/components/tracker/project-dot";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { isFiltered, NO_FILTERS, NONE, type FilterOption, type IdFilter, type ReportFilterOptions, type ReportFilterState } from "@/lib/reports/filters";
import { MAX_DESCRIPTION_LENGTH } from "@/lib/text";
import { cn } from "@/lib/utils";

/** A pause in typing this long applies the description filter. */
const TYPING_PAUSE_MS = 400;

const MENUS: { key: IdFilter; label: string; search: string; none?: string }[] = [
  { key: "team", label: "Team", search: "Search people" },
  { key: "client", label: "Client", search: "Search clients", none: "(No client)" },
  { key: "project", label: "Project", search: "Search projects", none: "(No project)" },
  { key: "tag", label: "Tag", search: "Search tags", none: "(No tag)" },
];

type Props = { filters: ReportFilterState; options: ReportFilterOptions; onChange: (filters: ReportFilterState) => void };

/** One entry of the list of what is on, and how to turn just that one off. */
type Active = { key: string; text: string; without: ReportFilterState };

function activeFilters(filters: ReportFilterState, options: ReportFilterOptions): Active[] {
  const picked = MENUS.flatMap((menu) =>
    filters[menu.key].map((id) => {
      const name = id === NONE ? menu.none : options[menu.key]?.find((o) => o.id === id)?.name;
      return { key: `${menu.key}:${id}`, text: `${menu.label}: ${name ?? "unknown"}`, without: { ...filters, [menu.key]: filters[menu.key].filter((other) => other !== id) } };
    }),
  );
  if (filters.billable !== null) picked.push({ key: "billable", text: filters.billable ? "Billable only" : "Non-billable only", without: { ...filters, billable: null } });
  if (filters.description) picked.push({ key: "description", text: `Description: “${filters.description}”`, without: { ...filters, description: "" } });
  return picked;
}

/**
 * The filters every report shares. It holds no report state: the page keeps the filters in the URL. Under 768px the
 * controls fold behind one button; what is on stays listed either way.
 */
export function ReportFilters({ filters, options, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const active = activeFilters(filters, options);
  return (
    <>
      <Button type="button" variant="outline" data-ux="filters-trigger" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((v) => !v)} className="md:hidden">
        <SlidersHorizontal aria-hidden />
        {active.length ? `Filters (${active.length})` : "Filters"}
      </Button>
      <div id={panel} className={cn("max-md:order-last max-md:w-full md:contents", !open && "max-md:hidden")}>
        <div role="group" aria-label="Filters" data-testid="report-filters" className="flex flex-wrap items-center gap-2">
          {MENUS.map((menu) => {
            const offered = options[menu.key];
            return offered && <FilterMenu key={menu.key} menu={menu} options={offered} chosen={filters[menu.key]} onChange={(ids) => onChange({ ...filters, [menu.key]: ids })} />;
          })}
          <NativeSelect
            aria-label="Billable"
            value={filters.billable === null ? "" : filters.billable ? "yes" : "no"}
            onChange={(e) => onChange({ ...filters, billable: e.target.value === "" ? null : e.target.value === "yes" })}
          >
            <option value="">All entries</option>
            <option value="yes">Billable</option>
            <option value="no">Non-billable</option>
          </NativeSelect>
          <DescriptionFilter value={filters.description} onCommit={(description) => onChange({ ...filters, description })} />
        </div>
      </div>
    </>
  );
}

/** What is filtering the report right now: each removable, or all at once. Nothing is drawn when nothing is. */
export function ActiveFilters({ filters, options, onChange }: Props) {
  if (!isFiltered(filters)) return null;
  return (
    <div data-testid="active-filters" className="flex flex-wrap items-center gap-2">
      <ul aria-label="Active filters" className="contents">
        {activeFilters(filters, options).map((f) => (
          <li key={f.key} className="flex min-w-0">
            <button
              type="button"
              aria-label={`Remove filter ${f.text}`}
              onClick={() => onChange(f.without)}
              className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border bg-card pr-2 pl-3 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="truncate">{f.text}</span>
              <X aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="sm" onClick={() => onChange(NO_FILTERS)}>
        Clear filters
      </Button>
    </div>
  );
}

type MenuProps = { menu: (typeof MENUS)[number]; options: FilterOption[]; chosen: string[]; onChange: (ids: string[]) => void };

function FilterMenu({ menu, options, chosen, onChange }: MenuProps) {
  return (
    <Popover>
      <PopoverTrigger data-testid={`filter-${menu.key}`} aria-label={chosen.length ? `${menu.label}, ${chosen.length} selected` : menu.label} className={cn(buttonVariants({ variant: "outline" }))}>
        {menu.label}
        {chosen.length > 0 && <span className="rounded-full bg-primary px-1.5 text-xs leading-5 text-primary-foreground tabular-nums">{chosen.length}</span>}
        <ChevronDown aria-hidden className="size-4 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent className="w-72" aria-label={`Filter by ${menu.label.toLowerCase()}`}>
        <FilterList menu={menu} options={options} chosen={chosen} onChange={onChange} />
      </PopoverContent>
    </Popover>
  );
}

/** The popover's contents. Mounted only while it is open, so each opening starts with an empty search. */
function FilterList({ menu, options, chosen, onChange }: MenuProps) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLocaleLowerCase();
  const offered: FilterOption[] = menu.none ? [{ id: NONE, name: menu.none, archived: false }, ...options] : options;
  const rows: PanelRow[] = offered
    .filter((o) => `${o.name}\n${o.detail ?? ""}`.toLocaleLowerCase().includes(q))
    .map((o) => ({
      key: o.id,
      selected: chosen.includes(o.id),
      onSelect: () => onChange(chosen.includes(o.id) ? chosen.filter((id) => id !== o.id) : [...chosen, o.id]),
      content: <OptionLabel option={o} />,
    }));
  return <PickerPanel label={menu.search} placeholder={menu.search} query={query} onQuery={setQuery} rows={rows} multiple empty="No matches." />;
}

function OptionLabel({ option }: { option: FilterOption }) {
  return (
    <>
      {option.color && <ProjectDot color={option.color} />}
      <span className="min-w-0 truncate" title={option.name}>
        {option.name}
      </span>
      {option.detail && <span className="min-w-0 truncate text-xs text-muted-foreground">{option.detail}</span>}
      {option.archived && <span className="ml-auto shrink-0 text-xs text-muted-foreground">Archived</span>}
    </>
  );
}

/** Applies after a pause in typing, on Enter and on leaving the box. */
function DescriptionFilter({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(value);
  }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function commit(next: string) {
    clearTimeout(timer.current);
    if (next !== value) onCommit(next);
  }

  return (
    <Input
      type="search"
      aria-label="Description contains"
      placeholder="Description contains"
      maxLength={MAX_DESCRIPTION_LENGTH}
      value={draft}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => commit(next), TYPING_PAUSE_MS);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) commit(draft);
      }}
      onBlur={() => commit(draft)}
      className="min-w-48 flex-1 lg:max-w-60"
    />
  );
}
