import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** The filter bar's four menus, its billable select and its description box, as wide as the real ones. */
const FILTERS = ["w-20", "w-20", "w-24", "w-18", "w-28", "min-w-40 flex-1 max-w-72"];
const TABLE_ROWS = 6;

/** The toolbar: the date field, the filters (one button below 768px) and the export. `date` is the date field's block. */
export function ToolbarSkeleton({ date }: { date: React.ReactNode }) {
  return (
    <div data-testid="summary-filters" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {date}
        <div className="hidden min-w-0 flex-1 flex-wrap items-center gap-2 md:flex">
          {FILTERS.map((width, i) => (
            <Skeleton key={i} className={cn("h-9", width)} />
          ))}
        </div>
        <Skeleton className="h-9 w-24 md:hidden" />
        <Skeleton className="ml-auto h-9 w-31" />
      </div>
      {/* The place of the updating indicator, which stacks under the toolbar below `lg`. */}
      <div className="h-4 lg:hidden" />
    </div>
  );
}

const DATE = <Skeleton className="h-9 w-full md:w-44" />;

function TotalsSkeleton() {
  return (
    <div data-testid="summary-totals" className="flex h-8 w-full items-center gap-6">
      <Skeleton className="h-6 w-28" />
      <Skeleton className="h-4 w-24" />
    </div>
  );
}

/** The Detailed report before its data arrives: the toolbar, then the table under its totals. */
export function DetailedSkeleton() {
  return (
    <SkeletonRegion label="Loading the detailed report" className="flex flex-col gap-3">
      <ToolbarSkeleton date={DATE} />
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="border-b px-4 py-2">
          <TotalsSkeleton />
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
      <ToolbarSkeleton date={DATE} />
      <div className="flex h-64 flex-col gap-3 rounded-lg border bg-card px-4 py-3 shadow-xs">
        <TotalsSkeleton />
        <Skeleton className="min-h-0 w-full flex-1" />
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
        <div data-testid="summary-skeleton-table" className="overflow-hidden rounded-lg border bg-card shadow-xs">
          <div className="h-[49px] border-b" />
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
