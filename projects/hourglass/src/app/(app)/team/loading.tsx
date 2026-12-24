import { PageContainer } from "@/components/layout/page";
import { ListCardSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

/** The page's own blocks: title row, the invite row, the members heading and the list. */
export default function Loading() {
  return (
    <SkeletonRegion label="Loading the team">
      <PageContainer className="gap-4">
        <div className="flex min-h-10 items-center">
          <Skeleton className="h-8 w-24" />
        </div>
        <div className="@container">
          <Skeleton className="h-[168px] @[480px]:h-[140px] @[640px]:h-[84px]" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-40" />
          <ListCardSkeleton rows={4} />
        </div>
      </PageContainer>
    </SkeletonRegion>
  );
}
