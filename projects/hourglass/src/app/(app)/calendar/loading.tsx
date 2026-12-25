import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

const DAYS = 7;
const BAR = "animate-none bg-muted-foreground/20";

/** The loaded page's frame: a 36px toolbar row, then the grid filling the rest, its day headers in place. */
export default function Loading() {
  return (
    <SkeletonRegion label="Loading the calendar" className="flex h-full min-h-0 flex-col gap-3 p-3 md:p-4">
      <div className="flex h-9 items-center gap-3">
        <Skeleton className="h-9 w-24 animate-none" />
        <Skeleton className="size-9 animate-none" />
        <Skeleton className="h-9 w-56 min-w-0 animate-none" />
        <Skeleton className="h-9 w-16 animate-none" />
      </div>
      <div className="min-h-64 flex-1 overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="grid h-14 border-b" style={{ gridTemplateColumns: `4rem repeat(${DAYS}, minmax(0, 1fr))` }}>
          <div />
          {Array.from({ length: DAYS }, (_, i) => (
            <div key={i} className="flex flex-col justify-center gap-2 px-2">
              <Skeleton className={`h-4 w-12 max-w-full ${BAR}`} />
              <Skeleton className={`h-3 w-16 max-w-full ${BAR}`} />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}
