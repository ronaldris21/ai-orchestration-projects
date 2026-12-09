import { PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

const ROWS = 3;

export default function Loading() {
  return (
    <PageSkeleton label="Loading the time tracker" frame="container">
      <div className="@container rounded-lg border bg-card p-2 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 @[640px]:h-14 @[640px]:flex-nowrap @[640px]:px-1">
          <Skeleton className="h-10 min-w-60 flex-1 basis-full @[640px]:basis-auto" />
          <Skeleton className="h-10 w-32" />
          <Skeleton className="h-10 w-28" />
          <Skeleton className="h-10 w-24 flex-1 @[640px]:flex-none" />
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <Skeleton className="h-6 w-28" />
          <Skeleton className="h-5 w-32" />
        </div>
        <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
          <div className="flex h-10 items-center justify-between border-b bg-muted/50 px-4">
            <Skeleton className="h-4 w-24 bg-muted-foreground/20" />
            <Skeleton className="h-4 w-20 bg-muted-foreground/20" />
          </div>
          <div className="divide-y">
            {Array.from({ length: ROWS }, (_, i) => (
              <div key={i} className="flex min-h-11 items-center gap-4 px-4 py-2">
                <Skeleton className="h-4 flex-1" />
                <Skeleton className="h-4 w-20" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </PageSkeleton>
  );
}
