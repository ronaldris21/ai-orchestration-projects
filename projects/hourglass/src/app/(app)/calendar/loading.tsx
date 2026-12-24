import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

const DAYS = 7;

export default function Loading() {
  return (
    <SkeletonRegion label="Loading the calendar" className="flex h-full min-h-0 flex-col gap-2 p-2 md:p-3">
      <div className="flex h-9 shrink-0 items-center gap-2">
        <Skeleton className="h-9 w-28 animate-none" />
        <Skeleton className="h-9 w-24 animate-none" />
        <Skeleton className="ml-auto h-9 w-40 animate-none" />
        <Skeleton className="h-9 w-20 animate-none" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="grid h-14 grid-cols-[3.5rem_repeat(3,minmax(0,1fr))] border-b md:grid-cols-[3.5rem_repeat(7,minmax(0,1fr))]">
          <div />
          {Array.from({ length: DAYS }, (_, i) => (
            <div key={i} className="flex flex-col justify-center gap-1 px-2 max-md:nth-[n+5]:hidden">
              <Skeleton className="h-4 w-12 animate-none bg-muted-foreground/20" />
              <Skeleton className="h-3 w-16 animate-none bg-muted-foreground/20" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}
