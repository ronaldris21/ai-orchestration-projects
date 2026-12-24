"use client";

import { ChevronDown, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { PickerPanel, type PanelRow } from "@/components/tracker/picker-panel";
import { ProjectDot } from "@/components/tracker/project-dot";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { activeFilters, FILTER_LABELS, NO_FILTERS, NONE, NONE_LABELS, type ActiveFilter, type FilterOption, type IdFilter, type ReportFilterOptions, type ReportFilterState } from "@/lib/reports/filters";
import { MAX_DESCRIPTION_LENGTH } from "@/lib/text";
import { cn } from "@/lib/utils";

/** A pause in typing this long applies the description filter. */
const TYPING_PAUSE_MS = 400;

const MENUS: { key: IdFilter; search: string; none?: string }[] = [
  { key: "team", search: "Search people" },
  { key: "client", search: "Search clients", none: NONE_LABELS.client },
  { key: "project", search: "Search projects", none: NONE_LABELS.project },
  { key: "tag", search: "Search tags", none: NONE_LABELS.tag },
];

type Props = { filters: ReportFilterState; options: ReportFilterOptions; onChange: (filters: ReportFilterState) => void; action?: React.ReactNode };

/**
 * The filters every report shares, then the ones that are on, each removable. Under 768px the controls fold into one
 * "Filters (n)" button. It holds no report state: the page keeps the filters in the URL. `action` ends the first row.
 */
export function ReportFilters({ filters, options, onChange, action }: Props) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const active = activeFilters(filters, options);
  return (
    <>
      <Button variant="outline" data-ux="filters-trigger" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((v) => !v)} className="md:hidden">
        <SlidersHorizontal aria-hidden />
        {active.length ? `Filters (${active.length})` : "Filters"}
      </Button>
      <div
        id={panel}
        role="group"
        aria-label="Filters"
        data-testid="report-filters"
        className={cn("gap-2 max-md:order-last max-md:basis-full max-md:grid-cols-2 md:flex md:min-w-0 md:flex-1 md:flex-wrap md:items-center", open ? "max-md:grid" : "max-md:hidden")}
      >
        <Controls filters={filters} options={options} onChange={onChange} />
      </div>
      {action}
      {active.length > 0 && <Chips active={active} onChange={onChange} />}
    </>
  );
}

function Controls({ filters, options, onChange }: Pick<Props, "filters" | "options" | "onChange">) {
  return (
    <>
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
    </>
  );
}

/** A chip or "Clear filters" takes itself away: focus goes on to a chip that stays, else back to the date field. */
function keepFocus(button: HTMLElement, last: boolean) {
  const beside = button.previousElementSibling ?? button.nextElementSibling;
  const next = last ? button.closest("form")?.querySelector('[data-ux="date-trigger"]') : beside;
  if (next instanceof HTMLElement) next.focus();
}

/** What is filtering the report now: each comes off on its own, or all at once. */
function Chips({ active, onChange }: { active: ActiveFilter[]; onChange: Props["onChange"] }) {
  const remove = (button: HTMLElement, filters: ReportFilterState, last: boolean) => {
    keepFocus(button, last);
    onChange(filters);
  };
  return (
    <div className="order-last flex basis-full flex-wrap items-center gap-2">
      {active.map((filter) => (
        <Button
          key={filter.key}
          variant="outline"
          size="sm"
          aria-label={`Remove filter ${filter.label}`}
          onClick={(e) => remove(e.currentTarget, filter.without, active.length === 1)}
          className="max-w-full rounded-full bg-accent text-accent-foreground"
        >
          <span className="max-w-60 truncate">{filter.label}</span>
          <X aria-hidden />
        </Button>
      ))}
      <Button variant="ghost" size="sm" onClick={(e) => remove(e.currentTarget, NO_FILTERS, true)}>
        Clear filters
      </Button>
    </div>
  );
}

type MenuProps = { menu: (typeof MENUS)[number]; options: FilterOption[]; chosen: string[]; onChange: (ids: string[]) => void };

function FilterMenu({ menu, options, chosen, onChange }: MenuProps) {
  const label = FILTER_LABELS[menu.key];
  return (
    <Popover>
      <PopoverTrigger data-testid={`filter-${menu.key}`} aria-label={chosen.length ? `${label}, ${chosen.length} selected` : label} className={cn(buttonVariants({ variant: "outline" }), "max-md:justify-between")}>
        {label}
        {chosen.length > 0 && <span className="rounded-full bg-primary px-1.5 text-xs leading-5 text-primary-foreground tabular-nums">{chosen.length}</span>}
        <ChevronDown aria-hidden className="size-4 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent className="w-72" aria-label={`Filter by ${label.toLowerCase()}`}>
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
      className="min-w-0 max-md:col-span-2 md:min-w-40 md:flex-1 md:max-w-64"
    />
  );
}
