import { TOOLBAR_PAGE_FRAME } from "@/components/layout/page";
import { ListCardSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <SkeletonRegion label="Loading projects" className={TOOLBAR_PAGE_FRAME}>
      <div className="flex min-h-9 flex-wrap items-center gap-2 md:gap-x-3">
        <Skeleton className="hidden h-7 w-24 lg:block" />
        <Skeleton className="h-9 min-w-0 flex-1 basis-40 md:max-w-56" />
        <Skeleton className="h-9 w-36 md:order-last md:ml-auto" />
        <div className="flex basis-full gap-2 md:basis-auto">
          <Skeleton className="h-9 flex-1 md:w-28 md:flex-none" />
          <Skeleton className="h-9 flex-1 md:w-36 md:flex-none" />
          <Skeleton className="h-9 flex-1 @[612px]:hidden" />
        </div>
        <div className="flex h-4 basis-full items-center md:h-5 md:basis-auto">
          <Skeleton className="h-3 w-20" />
        </div>
      </div>
      <ListCardSkeleton />
    </SkeletonRegion>
  );
}
