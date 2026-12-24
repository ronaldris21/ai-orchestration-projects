import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

/** The filter bar's four menus, its billable select and its description box. */
const FILTERS = ["w-24", "w-24", "w-24", "w-20", "w-32", "min-w-60 flex-1 lg:max-w-80"];
const TABLE_ROWS = 6;

/** The Weekly report before its data arrives, at the loaded page's heights so the reveal moves nothing. */
export function WeeklySkeleton() {
  return (
    <SkeletonRegion label="Loading the weekly report" className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Skeleton className="h-9 w-52" />
          <Skeleton className="ml-auto h-10 w-70" />
        </div>
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((width, i) => (
            <Skeleton key={i} className={`h-9 ${width}`} />
          ))}
        </div>
        <div className="h-4 lg:hidden" />
      </div>
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="flex h-14 items-center border-b px-4">
          <Skeleton className="h-7 w-32" />
        </div>
        <div className="h-11 border-b bg-muted/50" />
        {Array.from({ length: TABLE_ROWS }, (_, i) => (
          <div key={i} className="flex h-11 items-center justify-between gap-4 border-b px-4 last:border-0">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}
