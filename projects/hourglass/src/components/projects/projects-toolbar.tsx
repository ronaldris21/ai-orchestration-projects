"use client";

import { STATUS_LABELS } from "@/components/catalog/catalog-toolbar";
import type { ListFilters } from "@/components/catalog/use-list-filters";
import { NativeSelect } from "@/components/ui/input";
import { PageToolbar } from "@/components/ui/page-toolbar";
import { SearchInput } from "@/components/ui/search-input";
import { parseSort, sortParams, type ProjectSort } from "@/components/projects/projects-list";
import type { ArchiveStatus } from "@/server/catalog-common";

export type ProjectQuery = { status: ArchiveStatus; search: string; client: string; sort: ProjectSort };
export type FilterClient = { id: string; name: string; archived: boolean };

const SORT_LABELS = {
  "name:asc": "Name A–Z",
  "name:desc": "Name Z–A",
  "client:asc": "Client A–Z",
  "client:desc": "Client Z–A",
  "tracked:desc": "Most tracked",
  "tracked:asc": "Least tracked",
} as const;

type Props = { query: ProjectQuery; clients: FilterClient[]; matches: number; filters: ListFilters };

/** Search, status, client and, where the table has no Client column, a sort choice; the match count on the right. */
export function ProjectsToolbar({ query, clients, matches, filters }: Props) {
  return (
    <div className="@container">
      <PageToolbar
        figure={
          <span data-testid="match-count" aria-live="polite">
            {matches} {matches === 1 ? "project" : "projects"}
          </span>
        }
      >
        <SearchInput
          aria-label="Search projects"
          placeholder="Search by name"
          value={filters.query}
          onChange={(e) => filters.setQuery(e.target.value)}
          wrapperClassName="basis-full @[580px]:basis-64"
        />
        <NativeSelect aria-label="Filter projects by status" value={query.status} onChange={(e) => filters.setStatus(e.target.value as ArchiveStatus)} className="min-w-0 flex-1 @[580px]:w-32 @[580px]:flex-none">
          {Object.entries(STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="Filter projects by client" value={query.client} onChange={(e) => filters.setParams({ client: e.target.value })} className="min-w-0 flex-1 @[580px]:w-44 @[580px]:flex-none">
          <option value="">All clients</option>
          <option value="none">No client</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.archived ? `${c.name} (archived)` : c.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Sort projects"
          value={`${query.sort.key}:${query.sort.dir}`}
          onChange={(e) => {
            const [sort, dir] = e.target.value.split(":");
            filters.setParams(sortParams(parseSort(sort, dir)));
          }}
          className="min-w-0 flex-1 @[580px]:hidden"
        >
          {Object.entries(SORT_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
      </PageToolbar>
    </div>
  );
}
