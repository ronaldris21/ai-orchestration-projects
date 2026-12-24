import { ListCardSkeleton, PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading the timesheet" frame="container">
      <div className="flex flex-wrap items-center gap-3">
        <Skeleton className="h-8 w-41" />
        <Skeleton className="h-6 w-36" />
        <Skeleton className="ml-auto h-9 w-40" />
      </div>
      <ListCardSkeleton rows={4} />
    </PageSkeleton>
  );
}
