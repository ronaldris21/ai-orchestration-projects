import { ListCardSkeleton, PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading the team" frame="container">
      <div className="@container">
        <Skeleton className="h-[282px] rounded-lg @[480px]:h-[266px] @[640px]:h-[132px]" />
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <Skeleton className="h-6 w-24" />
          <Skeleton className="h-5 w-16" />
        </div>
        <ListCardSkeleton rows={3} />
      </div>
    </PageSkeleton>
  );
}
