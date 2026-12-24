import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

const DAYS = 7;
const STILL = "animate-none";

/** The loaded page's frame: a one-row toolbar over a grid that fills the rest, so nothing moves when the data arrives. */
export default function Loading() {
  return (
    <SkeletonRegion label="Loading the calendar" className="flex h-full min-h-0 flex-col gap-2 p-2 md:p-4">
      <div className="flex min-h-9 items-center gap-2">
        <Skeleton className={`h-8 w-28 ${STILL}`} />
        <Skeleton className={`size-8 ${STILL}`} />
        <Skeleton className={`h-8 w-44 ${STILL}`} />
        <Skeleton className={`h-8 w-16 ${STILL}`} />
      </div>
      <div className="min-h-80 flex-1 overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="grid h-14 border-b" style={{ gridTemplateColumns: `3.5rem repeat(${DAYS}, minmax(0, 1fr))` }}>
          <div />
          {Array.from({ length: DAYS }, (_, i) => (
            <div key={i} className="flex flex-col justify-center gap-1.5 px-2">
              <Skeleton className={`h-4 w-12 max-w-full bg-muted-foreground/20 ${STILL}`} />
              <Skeleton className={`h-3 w-16 max-w-full bg-muted-foreground/20 ${STILL}`} />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}
