import { PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading settings">
      <div className="flex flex-col gap-6 md:flex-row">
        <Skeleton className="h-8 md:w-48 md:shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <Skeleton className="h-5 w-32" />
          <div className="flex items-center gap-4 rounded-lg border bg-background p-5">
            <Skeleton className="size-12" />
            <Skeleton className="h-9 w-64" />
          </div>
        </div>
      </div>
    </PageSkeleton>
  );
}
