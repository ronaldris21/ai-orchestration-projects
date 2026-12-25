import { TOOLBAR_PAGE_FRAME } from "@/components/layout/page";
import { ListCardSkeleton } from "@/components/layout/page-skeleton";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <SkeletonRegion label="Loading the team" className={TOOLBAR_PAGE_FRAME}>
      <div className="flex min-h-9 flex-wrap items-center gap-2 md:gap-x-3">
        <div className="max-md:basis-full">
          <Skeleton className="h-7 w-24" />
        </div>
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-9 basis-full max-md:order-last md:max-w-60 md:flex-1 md:basis-52" />
        <Skeleton className="ml-auto h-9 w-24" />
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between">
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-5 w-20" />
        </div>
        <ListCardSkeleton rows={3} />
      </div>
    </SkeletonRegion>
  );
}
