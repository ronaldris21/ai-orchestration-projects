"use client";

import { Search } from "lucide-react";
import { Input, NativeSelect } from "@/components/ui/input";
import type { ArchiveStatus } from "@/server/catalog-common";
import type { ListFilters } from "./use-list-filters";

const STATUS_LABELS: Record<ArchiveStatus, string> = { active: "Active", archived: "Archived", all: "All" };

type Props = {
  /** Plural, lower case: "clients". It names the controls for screen readers. */
  noun: string;
  status: ArchiveStatus;
  filters: ListFilters;
  /** The add form, when the viewer can add. It sits last in tab order and on the right when the toolbar is one row. */
  children?: React.ReactNode;
  /** More filters of this list, after the status and before the search. */
  extra?: React.ReactNode;
};

/** Status filter, search and (optionally) an add form. Re-flows on its own width, not the window's. */
export function CatalogToolbar({ noun, status, filters, children, extra }: Props) {
  return (
    <div data-ux="page-toolbar" className="@container">
      <div className="flex flex-wrap items-start gap-3 @[740px]:flex-nowrap">
        <div className="flex min-w-0 flex-wrap gap-3 @[740px]:flex-1">
          <NativeSelect
            aria-label={`Filter ${noun} by status`}
            value={status}
            onChange={(e) => filters.setStatus(e.target.value as ArchiveStatus)}
            // With a second filter beside it, a phone gives the two one row.
            className={extra ? "w-[calc(50%-0.375rem)] @[480px]:w-36" : "w-full @[480px]:w-36"}
          >
            {(Object.keys(STATUS_LABELS) as ArchiveStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
          {extra}
          <div className="relative min-w-60 flex-1 basis-60 @[740px]:max-w-72">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input type="search" aria-label={`Search ${noun}`} placeholder="Search by name" value={filters.query} onChange={(e) => filters.setQuery(e.target.value)} className="pl-9" />
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
