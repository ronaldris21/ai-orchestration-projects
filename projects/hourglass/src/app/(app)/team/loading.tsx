import { ListCardSkeleton, PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading the team" frame="bar">
      <div className="@container">
        <Skeleton className="h-[152px] rounded-lg @[640px]:h-[60px]" />
      </div>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-24" />
        <ListCardSkeleton rows={3} />
      </div>
    </PageSkeleton>
  );
}
