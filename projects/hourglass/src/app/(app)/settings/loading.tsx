import { PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading settings" frame="container">
      <div className="@container">
        <div className="flex flex-col gap-6 @[720px]:flex-row">
          <Skeleton className="h-8 @[720px]:w-48 @[720px]:shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <Skeleton className="h-6 w-28" />
            <div className="flex items-center gap-4 rounded-lg border bg-card p-5 shadow-xs">
              <Skeleton className="size-12 shrink-0 rounded-lg" />
              <Skeleton className="h-10 w-64" />
            </div>
          </div>
        </div>
      </div>
    </PageSkeleton>
  );
}
