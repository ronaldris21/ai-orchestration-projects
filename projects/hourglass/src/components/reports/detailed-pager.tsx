import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Props = { page: number; pageCount: number; pageSize: number; count: number; query: string };

function PageLink({ label, page, query, enabled }: { label: string; page: number; query: string; enabled: boolean }) {
  if (!enabled) {
    return (
      <Button variant="outline" disabled>
        {label}
      </Button>
    );
  }
  return (
    <Link href={`/reports/detailed?${query}${page > 1 ? `&page=${page}` : ""}`} className={cn(buttonVariants({ variant: "outline" }))}>
      {label}
    </Link>
  );
}

/** "Showing 51–100 of 120" and the way to the pages around this one. `query` is the report's state without the page. */
export function DetailedPager({ page, pageCount, pageSize, count, query }: Props) {
  if (count === 0) return null;
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3">
      <p data-testid="detailed-range" className="text-sm text-muted-foreground tabular-nums">
        Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, count)} of {count}
      </p>
      {pageCount > 1 && (
        <div className="flex gap-2">
          <PageLink label="Previous" page={page - 1} query={query} enabled={page > 1} />
          <PageLink label="Next" page={page + 1} query={query} enabled={page < pageCount} />
        </div>
      )}
    </nav>
  );
}
