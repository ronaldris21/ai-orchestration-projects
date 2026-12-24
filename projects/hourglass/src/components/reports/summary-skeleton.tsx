import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** The toolbar's desktop controls after the date field: the menus, the billable select and the description box. */
const FILTERS = ["w-22", "w-22", "w-24", "w-18", "w-30", "min-w-40 flex-1 lg:max-w-60"];
const TABLE_ROWS = 6;

/** The toolbar as one row: the date field, the folded-filters button on a phone or the filters themselves, and export. */
export function ToolbarRowSkeleton() {
  return (
    <>
      <Skeleton className="h-9 max-md:flex-1 md:w-52" />
      <Skeleton className="h-9 w-24 md:hidden" />
      {FILTERS.map((width, i) => (
        <Skeleton key={i} className={cn("h-9 max-md:hidden", width)} />
      ))}
      <Skeleton className="ml-auto h-9 w-11 sm:w-31" />
    </>
  );
}

function TotalsSkeleton() {
  return (
    <div data-testid="summary-totals" className="flex h-14 items-center gap-8 px-4">
      <Skeleton className="h-7 w-32" />
      <Skeleton className="h-6 w-28" />
    </div>
  );
}

function Rows({ height }: { height: string }) {
  return Array.from({ length: TABLE_ROWS }, (_, i) => (
    <div key={i} className={cn("flex items-center justify-between gap-4 border-b px-4 last:border-0", height)}>
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-4 w-24" />
    </div>
  ));
}

function Filters() {
  return (
    <div data-testid="summary-filters" className="flex flex-wrap items-center gap-2">
      <ToolbarRowSkeleton />
    </div>
  );
}

/** The Detailed report before its data arrives: the toolbar, then the totals over the entries. */
export function DetailedSkeleton() {
  return (
    <SkeletonRegion label="Loading the detailed report" className="flex flex-col gap-4">
      <Filters />
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <TotalsSkeleton />
        <div className="h-10 border-y bg-muted/50" />
        <Rows height="h-13" />
      </div>
    </SkeletonRegion>
  );
}

/** The Summary report before its data arrives, at the loaded page's heights so the reveal moves nothing. The page's own title and tab row come from the layout. */
export function SummarySkeleton() {
  return (
    <SkeletonRegion label="Loading report" className="flex flex-col gap-4">
      <Filters />
      <div className="@container">
        <div className="grid grid-cols-1 gap-4 @[880px]:grid-cols-[minmax(0,1fr)_25rem]">
          <div className="rounded-lg border bg-card shadow-xs">
            <TotalsSkeleton />
            <div className="h-[201px] border-t p-3">
              <Skeleton className="h-full w-full" />
            </div>
          </div>
          <div data-testid="summary-skeleton-table" className="overflow-hidden rounded-lg border bg-card shadow-xs @[880px]:col-span-2">
            <div className="flex min-h-12 items-center gap-4 border-b px-4">
              <Skeleton className="h-8 w-40" />
              <Skeleton className="h-8 w-36" />
            </div>
            <div className="h-10 border-b bg-muted/50" />
            <Rows height="h-11" />
          </div>
          <div className="flex items-center justify-center rounded-lg border bg-card p-3 shadow-xs @[880px]:col-start-2 @[880px]:row-start-1">
            <Skeleton className="size-36 rounded-full" />
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}
