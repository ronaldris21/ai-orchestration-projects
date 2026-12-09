import { ListCardSkeleton, PageSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton label="Loading the team">
      <Skeleton className="h-[108px] rounded-lg" />
      <ListCardSkeleton rows={3} />
    </PageSkeleton>
  );
}
