"use client";

import { NativeSelect } from "@/components/ui/input";
import { SearchField } from "@/components/ui/search-field";
import type { ArchiveStatus } from "@/server/catalog-common";
import type { ListFilters } from "./use-list-filters";

const STATUS_LABELS: Record<ArchiveStatus, string> = { active: "Active", archived: "Archived", all: "All" };

type Props = {
  /** Plural, lower case: "clients". It names the controls for screen readers. */
  noun: string;
  status: ArchiveStatus;
  filters: ListFilters;
  searchRef: React.Ref<HTMLInputElement>;
  /** The add form, when the viewer can add. It sits last in tab order and on the right when the toolbar is one row. */
  children?: React.ReactNode;
};

/** Search, status filter and (optionally) an add form. Re-flows on its own width, not the window's. */
export function CatalogToolbar({ noun, status, filters, searchRef, children }: Props) {
  return (
    <div className="@container">
      <div className="flex flex-wrap items-start gap-3 @[740px]:flex-nowrap">
        <div className="flex min-w-0 flex-wrap gap-3 @[740px]:flex-1">
          <SearchField label={`Search ${noun}`} inputRef={searchRef} value={filters.query} onChange={filters.setQuery} onClear={filters.clearSearch} className="min-w-60 flex-1 basis-60 @[740px]:max-w-72" />
          <NativeSelect
            aria-label={`Filter ${noun} by status`}
            value={status}
            onChange={(e) => filters.setStatus(e.target.value as ArchiveStatus)}
            className="w-full @[480px]:w-36"
          >
            {(Object.keys(STATUS_LABELS) as ArchiveStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </div>
        {children}
      </div>
    </div>
  );
}
