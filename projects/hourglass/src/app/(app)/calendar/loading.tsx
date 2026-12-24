import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

const DAYS = 7;

/** The loaded page's frame: one toolbar row over a grid that fills the rest, so nothing moves when the data arrives. */
export default function Loading() {
  return (
    <SkeletonRegion label="Loading the calendar" className="flex h-full min-h-0 flex-col gap-2 p-2 sm:p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-9 w-36" />
        <Skeleton className="h-6 w-40" />
        <div className="ml-auto flex items-center gap-2 max-sm:w-full">
          <Skeleton className="size-9" />
          <Skeleton className="h-9 w-56 max-sm:flex-1" />
          <Skeleton className="size-9" />
          <Skeleton className="size-9" />
        </div>
      </div>
      <div className="min-h-80 flex-1 overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="grid h-14 border-b" style={{ gridTemplateColumns: `3.5rem repeat(${DAYS}, minmax(0, 1fr))` }}>
          <div />
          {Array.from({ length: DAYS }, (_, i) => (
            <div key={i} className="flex flex-col justify-center gap-1 px-2">
              <Skeleton className="h-4 w-12 bg-muted-foreground/20" />
              <Skeleton className="h-3 w-16 bg-muted-foreground/20" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}
