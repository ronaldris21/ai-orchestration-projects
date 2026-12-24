import { ToolbarSkeleton } from "@/components/reports/summary-skeleton";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

const TABLE_ROWS = 6;

/** The Weekly report before its data arrives, at the loaded page's heights so the reveal moves nothing. */
export function WeeklySkeleton() {
  return (
    <SkeletonRegion label="Loading the weekly report" className="flex flex-col gap-3">
      <ToolbarSkeleton date={<Skeleton className="h-9 w-full md:w-72" />} />
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="flex h-[53px] items-center justify-between border-b px-4">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-9 w-40" />
        </div>
        <div className="h-10 border-b bg-muted/50" />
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
