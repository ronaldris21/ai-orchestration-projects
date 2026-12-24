import { SHEET } from "@/components/reports/report-head";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** The four filter menus, the billable select and the description box, as wide as they load from 768px up. */
const FILTERS = ["w-20", "w-22", "w-24", "w-18", "w-30", "min-w-44 flex-1 lg:max-w-72"];
const TABLE_ROWS = 6;

/** The row of controls every report starts with. Under 768px it is the date field and the Filters button. */
export function ToolbarSkeleton({ weekly = false }: { weekly?: boolean }) {
  return (
    <div data-testid={weekly ? undefined : "summary-filters"} className="flex flex-wrap items-center gap-2">
      <Skeleton className={cn("h-9", weekly ? "w-full lg:w-80" : "min-w-0 flex-1 md:w-72 md:flex-none")} />
      <Skeleton className="h-9 w-24 md:hidden" />
      <div className="hidden min-w-0 flex-1 flex-wrap gap-2 md:flex">
        {FILTERS.map((width, i) => (
          <Skeleton key={i} className={cn("h-9", width)} />
        ))}
      </div>
    </div>
  );
}

/** The head of the report's sheet: its totals and the export. */
export function HeadSkeleton() {
  return (
    <div data-testid="summary-totals" className="flex min-h-16 flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2">
      <div className="flex gap-x-8">
        {[0, 1].map((i) => (
          <div key={i}>
            <Skeleton className="h-4 w-10" />
            <Skeleton className="h-7 w-20" />
          </div>
        ))}
      </div>
      <Skeleton className="ml-auto h-9 w-9 sm:w-31" />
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

/** The Detailed report before its data arrives: the controls, then the sheet with its totals and rows. */
export function DetailedSkeleton() {
  return (
    <SkeletonRegion label="Loading the detailed report" className="flex flex-col gap-4">
      <ToolbarSkeleton />
      <div className={SHEET}>
        <HeadSkeleton />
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
      <ToolbarSkeleton />
      <div className={SHEET}>
        <HeadSkeleton />
        <div className="h-44 border-t p-4">
          <Skeleton className="h-full w-full" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
        <div className={SHEET}>
          <div className="h-13 border-b" />
          <div data-testid="summary-skeleton-table">
            <div className="h-10 border-b bg-muted/50" />
            <Rows height="h-11" />
          </div>
        </div>
        <div className="flex justify-center rounded-lg border bg-card p-4 shadow-xs">
          <Skeleton className="size-48 rounded-full" />
        </div>
      </div>
    </SkeletonRegion>
  );
}
