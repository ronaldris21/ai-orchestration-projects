"use client";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import type { ArchiveStatus } from "@/server/catalog-common";
import type { ListFilters } from "./use-list-filters";

type Props = {
  /** Plural, lower case: "clients". */
  noun: string;
  status: ArchiveStatus;
  search: string;
  filters: ListFilters;
  /** The first-run state: a sentence and, for a viewer who can add, the one action. */
  first: { description: string; action?: React.ReactNode };
};

/** "Nothing here": first run, no search match or an empty archive, each with its own sentence. */
export function CatalogEmpty({ noun, status, search, filters, first }: Props) {
  const q = search.trim();
  const testId = `${noun}-empty`;
  const Noun = noun[0]!.toUpperCase() + noun.slice(1);
  if (q) {
    return (
      <EmptyState
        bordered
        data-testid={testId}
        title={`No ${noun} match "${q}"`}
        description="Try a different name, or check the archived list."
        action={
          <Button variant="ghost" onClick={filters.clearSearch}>
            Clear search
          </Button>
        }
      />
    );
  }
  if (status === "archived") {
    return <EmptyState bordered data-testid={testId} title={`No archived ${noun}`} description={`${Noun} you archive show up here, and you can restore them at any time.`} />;
  }
  return <EmptyState bordered data-testid={testId} title={`No ${noun} yet`} description={first.description} action={first.action} />;
}
