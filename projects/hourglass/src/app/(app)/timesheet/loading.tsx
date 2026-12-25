import { ListCardSkeleton, PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading the timesheet" frame="container">
      <div className="flex items-center gap-2">
        <Skeleton className="h-9 min-w-0 flex-1 md:w-56 md:flex-none" />
        <Skeleton className="h-9 w-18" />
      </div>
      <ListCardSkeleton rows={4} />
    </PageSkeleton>
  );
}
