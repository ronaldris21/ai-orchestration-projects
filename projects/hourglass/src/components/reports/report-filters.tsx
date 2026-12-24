"use client";

import { ChevronDown, ListFilter, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PickerPanel, type PanelRow } from "@/components/tracker/picker-panel";
import { ProjectDot } from "@/components/tracker/project-dot";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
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

const activeCount = (f: ReportFilterState) => MENUS.reduce((n, m) => n + f[m.key].length, 0) + (f.billable === null ? 0 : 1) + (f.description ? 1 : 0);

/** The filter bar every report shares. It holds no report state: the page keeps the filters in the URL. Below 768px it
 * folds into one button that opens the same controls in a sheet. */
export function ReportFilters(props: Props) {
  const count = activeCount(props.filters);
  return (
    <>
      <div role="group" aria-label="Filters" data-testid="report-filters" className="hidden min-w-0 flex-1 flex-wrap items-center gap-2 md:flex">
        <FilterControls {...props} />
      </div>
      <Sheet>
        <SheetTrigger render={<Button variant="outline" data-ux="filters-trigger" className="md:hidden" />}>
          <ListFilter aria-hidden />
          {count > 0 ? `Filters (${count})` : "Filters"}
        </SheetTrigger>
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto p-4">
          <SheetTitle>Filters</SheetTitle>
          <div role="group" aria-label="Filters" data-testid="report-filters" className="flex flex-col items-stretch gap-2">
            <FilterControls {...props} />
          </div>
          <SheetClose render={<Button />}>Done</SheetClose>
        </SheetContent>
      </Sheet>
    </>
  );
}

function FilterControls({ filters, options, onChange }: Props) {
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

/** One chip per filter in force, each removing its own, and one button that removes all. */
export function ActiveFilters({ filters, options, onChange }: Props) {
  if (!isFiltered(filters)) return null;
  const chosen = MENUS.flatMap((menu) =>
    filters[menu.key].map((id) => ({
      key: `${menu.key}:${id}`,
      text: `${menu.label}: ${id === NONE ? menu.none : (options[menu.key]?.find((o) => o.id === id)?.name ?? id)}`,
      remove: { ...filters, [menu.key]: filters[menu.key].filter((other) => other !== id) },
    })),
  );
  if (filters.billable !== null) chosen.push({ key: "billable", text: filters.billable ? "Only billable" : "Only non-billable", remove: { ...filters, billable: null } });
  if (filters.description) chosen.push({ key: "description", text: `Contains “${filters.description}”`, remove: { ...filters, description: "" } });

  return (
    <div className="flex flex-wrap items-center gap-2">
      <ul aria-label="Active filters" className="contents">
        {chosen.map((chip) => (
          <li key={chip.key} className="flex max-w-full min-w-0">
            <Button variant="secondary" size="xs" aria-label={`Remove filter ${chip.text}`} onClick={() => onChange(chip.remove)} className="max-w-64 min-w-0">
              <span className="truncate">{chip.text}</span>
              <X aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="xs" onClick={() => onChange(NO_FILTERS)}>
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
  // Text still waiting for its pause when the box goes away (the sheet closes) is applied, not dropped.
  const waiting = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      waiting.current?.();
    },
    [],
  );

  function commit(next: string) {
    clearTimeout(timer.current);
    waiting.current = null;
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
        waiting.current = () => commit(next);
        timer.current = setTimeout(() => commit(next), TYPING_PAUSE_MS);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) commit(draft);
      }}
      onBlur={() => commit(draft)}
      className="min-w-40 shrink-0 md:max-w-72 md:flex-1 md:shrink"
    />
  );
}
