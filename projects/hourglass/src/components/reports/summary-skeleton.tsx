import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** The filter controls beside the date field, from 768px up: four menus, the billable select and the description box. */
const FILTERS = ["w-20", "w-20", "w-20", "w-16", "w-28", "min-w-40 max-w-64 flex-1"];
const TABLE_ROWS = 6;

/** The control row every report starts with: date field and filters (one button on a phone). */
export function ToolbarRowSkeleton({ testId, date }: { testId?: string; date?: React.ReactNode }) {
  return (
    <div data-testid={testId} className="flex flex-wrap items-center gap-2">
      {date ?? <Skeleton className="h-9 basis-full md:w-56 md:basis-auto" />}
      <Skeleton className="h-9 w-24 md:hidden" />
      <div className="hidden min-w-0 flex-1 flex-wrap gap-2 md:flex">
        {FILTERS.map((width, i) => (
          <Skeleton key={i} className={cn("h-9", width)} />
        ))}
      </div>
    </div>
  );
}

function TotalsSkeleton() {
  return (
    <div data-testid="summary-totals" className="flex h-7 w-full items-center gap-6 max-sm:h-11">
      <Skeleton className="h-6 w-28" />
      <Skeleton className="h-5 w-28" />
    </div>
  );
}

/** The Detailed report before its data arrives: the controls, then the totals and the rows. */
export function DetailedSkeleton() {
  return (
    <SkeletonRegion label="Loading the detailed report" className="flex flex-col gap-3">
      <ToolbarRowSkeleton testId="summary-filters" />
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="flex items-start gap-3 border-b px-4 py-2">
          <TotalsSkeleton />
          <Skeleton className="h-8 w-9 shrink-0 sm:w-48" />
        </div>
        <div className="h-10 border-b bg-muted/50" />
        {Array.from({ length: TABLE_ROWS }, (_, i) => (
          <div key={i} className="flex h-13 items-center justify-between gap-4 border-b px-4 last:border-0">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-24" />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}

/** The Summary report before its data arrives, at the loaded page's heights so the reveal moves nothing. The page's own title and tab row come from the layout. */
export function SummarySkeleton() {
  return (
    <SkeletonRegion label="Loading report" className="flex flex-col gap-3">
      <ToolbarRowSkeleton testId="summary-filters" />
      <div className="flex h-64 flex-col gap-2 rounded-lg border bg-card p-4 shadow-xs max-sm:h-96 max-sm:px-2">
        <TotalsSkeleton />
        <Skeleton className="min-h-0 w-full flex-1" />
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
        <div data-testid="summary-skeleton-table" className="overflow-hidden rounded-lg border bg-card shadow-xs">
          <div className="h-[49px] border-b" />
          <div className="h-11 border-b bg-muted/50" />
          {Array.from({ length: TABLE_ROWS }, (_, i) => (
            <div key={i} className="flex h-11 items-center justify-between gap-4 border-b px-4 last:border-0">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-24" />
            </div>
          ))}
        </div>
        <div className="flex justify-center rounded-lg border bg-card p-4 shadow-xs">
          <Skeleton className="size-56 rounded-full" />
        </div>
      </div>
    </SkeletonRegion>
  );
}
