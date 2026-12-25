"use client";

import { useRouter } from "next/navigation";
import { useSummaryUpdating } from "@/components/reports/summary-updating";
import { Pager } from "@/components/ui/pager";

type Props = { page: number; pageCount: number; pageSize: number; count: number; query: string };

/** The report's pager. `query` is the report's state without the page. One page still says how many entries it has. */
export function DetailedPager({ query, ...list }: Props) {
  const router = useRouter();
  const { startTransition } = useSummaryUpdating();
  if (list.count === 0) return null;
  if (list.pageCount === 1) {
    return (
      <p data-testid="detailed-range" className="text-sm text-muted-foreground tabular-nums">
        Showing 1–{list.count.toLocaleString("en-US")} of {list.count.toLocaleString("en-US")}
      </p>
    );
  }
  // A plain click goes through the report's transition, so paging shows the same pending state as a filter change.
  return <Pager {...list} path="/reports/detailed" query={query} rangeTestId="detailed-range" onNavigate={(href) => startTransition(() => router.push(href))} />;
}
