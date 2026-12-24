import { ListCardSkeleton } from "@/components/layout/page-skeleton";
import { PageContainer } from "@/components/layout/page";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

/** The page's own blocks: title row, the one-row toolbar and the table. */
export default function Loading() {
  return (
    <SkeletonRegion label="Loading projects">
      <PageContainer className="gap-4">
        <div className="flex min-h-10 items-center justify-between gap-4">
          <Skeleton className="h-8 w-32" />
          <Skeleton className="h-10 w-36" />
        </div>
        <div className="@container">
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-9 w-28" />
            <Skeleton className="h-9 w-40" />
            <Skeleton className="h-9 min-w-48 flex-1 @[740px]:max-w-72" />
          </div>
        </div>
        <ListCardSkeleton rows={8} />
      </PageContainer>
    </SkeletonRegion>
  );
}
