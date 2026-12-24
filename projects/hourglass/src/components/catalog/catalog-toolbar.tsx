"use client";

import { NativeSelect } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import type { ArchiveStatus } from "@/server/catalog-common";
import type { ListFilters } from "./use-list-filters";

export const STATUS_LABELS: Record<ArchiveStatus, string> = { active: "Active", archived: "Archived", all: "All" };

type Props = {
  /** Plural, lower case: "clients". It names the controls for screen readers. */
  noun: string;
  status: ArchiveStatus;
  filters: ListFilters;
  /** The add form, when the viewer can add. It sits last in tab order and on the right when the toolbar is one row. */
  children?: React.ReactNode;
};

/** Status filter, search and (optionally) an add form. Re-flows on its own width, not the window's. */
export function CatalogToolbar({ noun, status, filters, children }: Props) {
  return (
    <div data-ux="page-toolbar" className="@container">
      <div className="flex flex-wrap items-start gap-3 @[740px]:flex-nowrap">
        <div className="flex min-w-0 flex-wrap gap-3 @[740px]:flex-1">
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
          <SearchInput
            aria-label={`Search ${noun}`}
            placeholder="Search by name"
            value={filters.query}
            onChange={(e) => filters.setQuery(e.target.value)}
            wrapperClassName="min-w-60 flex-1 basis-60 @[740px]:max-w-72"
          />
        </div>
        {children}
      </div>
    </div>
  );
}
