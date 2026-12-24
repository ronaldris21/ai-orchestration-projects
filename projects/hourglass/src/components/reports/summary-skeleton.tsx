import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

const TABLE_ROWS = 6;

/** The date row and the filter row, at the loaded page's places: from `lg` the date sits in the title row. */
export function ControlsSkeleton() {
  return (
    <div data-testid="summary-filters" className="flex flex-col gap-3">
      <div className="flex w-full items-center gap-1 sm:gap-2 lg:absolute lg:top-4 lg:right-4 lg:w-auto">
        <Skeleton className="h-9 flex-1 lg:w-64 lg:flex-none" />
        <Skeleton className="size-9" />
        <Skeleton className="size-9" />
      </div>
      <div className="flex gap-2">
        <Skeleton className="h-9 w-24 md:hidden" />
        <div className="hidden flex-1 gap-2 md:flex">
          {["w-24", "w-24", "w-24", "w-20", "w-32"].map((width, i) => (
            <Skeleton key={i} className={`h-9 ${width}`} />
          ))}
          <Skeleton className="h-9 min-w-48 flex-1 lg:max-w-72" />
        </div>
        <Skeleton className="ml-auto h-9 w-31" />
      </div>
    </div>
  );
}

const Totals = () => (
  <div data-testid="summary-totals" className="flex h-7 w-full items-center gap-6">
    <Skeleton className="h-6 w-32" />
    <Skeleton className="h-6 w-32" />
  </div>
);

/** The Detailed report before its data arrives: the controls, then the table with its totals line. */
export function DetailedSkeleton() {
  return (
    <SkeletonRegion label="Loading the detailed report" className="flex flex-col gap-3">
      <ControlsSkeleton />
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="border-b px-4 py-3">
          <Totals />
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
      <ControlsSkeleton />
      <div className="flex h-64 flex-col gap-2 rounded-lg border bg-card p-4 shadow-xs">
        <Totals />
        <Skeleton className="min-h-0 w-full flex-1" />
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
        <div data-testid="summary-skeleton-table" className="overflow-hidden rounded-lg border bg-card shadow-xs">
          <div className="h-12.25 border-b" />
          <div className="h-10 border-b bg-muted/50" />
          {Array.from({ length: TABLE_ROWS }, (_, i) => (
            <div key={i} className="flex h-11 items-center justify-between gap-4 border-b px-4 last:border-0">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-24" />
            </div>
          ))}
        </div>
        <div className="flex justify-center rounded-lg border bg-card p-4 shadow-xs">
          <Skeleton className="size-48 rounded-full" />
        </div>
      </div>
    </SkeletonRegion>
  );
}
