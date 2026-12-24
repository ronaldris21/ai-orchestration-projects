import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

const DAYS = 7;

/** The loaded page's frame: a toolbar row, then a grid that takes the rest, so nothing moves on reveal. */
export default function Loading() {
  return (
    <SkeletonRegion label="Loading the calendar" className="flex h-full min-h-0 flex-col gap-3 p-3 md:p-4">
      <div className="flex min-h-9 flex-wrap items-center gap-x-6 gap-y-2">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-9 w-full sm:ml-auto sm:w-112" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="grid h-16 border-b" style={{ gridTemplateColumns: `3.5rem repeat(${DAYS}, minmax(0, 1fr))` }}>
          <div />
          {Array.from({ length: DAYS }, (_, i) => (
            <div key={i} className="flex flex-col justify-center gap-1.5 px-2">
              <Skeleton className="h-4 w-12 max-w-full bg-muted-foreground/20" />
              <Skeleton className="h-3 w-16 max-w-full bg-muted-foreground/20" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}
