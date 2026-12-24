import { ListCardSkeleton, PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading projects" frame="container" className="gap-4">
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-9 basis-full sm:basis-64" />
        <Skeleton className="h-9 flex-1 sm:w-32 sm:flex-none" />
        <Skeleton className="h-9 flex-1 sm:w-44 sm:flex-none" />
      </div>
      <ListCardSkeleton />
    </PageSkeleton>
  );
}
