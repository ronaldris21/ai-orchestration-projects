import { ListCardSkeleton, PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading the team" frame="container" className="gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <Skeleton className="h-9 basis-full sm:basis-72" />
          <Skeleton className="h-9 flex-1 sm:w-32 sm:flex-none" />
          <Skeleton className="h-9 w-20" />
        </div>
        <Skeleton className="h-4 w-56" />
      </div>
      <ListCardSkeleton rows={4} />
    </PageSkeleton>
  );
}
