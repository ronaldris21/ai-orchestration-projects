import { SHEET } from "@/components/reports/report-head";
import { ToolbarSkeleton } from "@/components/reports/summary-skeleton";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

const TABLE_ROWS = 6;

/** The Weekly report before its data arrives, at the loaded page's heights so the reveal moves nothing. */
export function WeeklySkeleton() {
  return (
    <SkeletonRegion label="Loading the weekly report" className="flex flex-col gap-4">
      <ToolbarSkeleton weekly />
      <div className={SHEET}>
        <div className="flex min-h-16 flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2">
          <Skeleton className="h-11 w-28" />
          <Skeleton className="h-10 w-44" />
          <Skeleton className="ml-auto h-9 w-9 sm:w-31" />
        </div>
        <div className="h-11 border-y bg-muted/50" />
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
