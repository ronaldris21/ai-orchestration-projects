import { PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

const DAYS = 7;

export default function Loading() {
  return (
    <PageSkeleton label="Loading the calendar" frame="container">
      <div className="flex flex-wrap items-center gap-3">
        <Skeleton className="h-8 w-28" />
        <Skeleton className="h-8 w-20" />
        <Skeleton className="h-6 w-36" />
        <Skeleton className="ml-auto h-9 w-28" />
      </div>
      <div className="h-[clamp(24rem,calc(100dvh-14rem),60rem)] overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="grid h-14 border-b" style={{ gridTemplateColumns: `3.5rem repeat(${DAYS}, minmax(0, 1fr))` }}>
          <div />
          {Array.from({ length: DAYS }, (_, i) => (
            <div key={i} className="flex flex-col justify-center gap-1.5 px-2">
              <Skeleton className="h-4 w-12 bg-muted-foreground/20" />
              <Skeleton className="h-3 w-16 bg-muted-foreground/20" />
            </div>
          ))}
        </div>
      </div>
    </PageSkeleton>
  );
}
