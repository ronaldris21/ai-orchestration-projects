import { TOOLBAR_PAGE_FRAME } from "@/components/layout/page";
import { ListCardSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <SkeletonRegion label="Loading the team" className={TOOLBAR_PAGE_FRAME}>
      <div className="flex min-h-9 flex-wrap items-center gap-2 md:gap-x-3">
        <Skeleton className="hidden h-7 w-16 lg:block" />
        <Skeleton className="h-[52px] basis-full md:h-9 md:w-[32rem] md:basis-auto" />
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between">
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-5 w-20" />
        </div>
        <ListCardSkeleton rows={5} />
      </div>
    </SkeletonRegion>
  );
}
