import { TOOLBAR_PAGE_FRAME } from "@/components/layout/page";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";

const DAYS = 7;
const PROJECTS = 5;

/** The title row, the week's control and the two cards, at the loaded page's heights so the reveal moves nothing. */
export default function Loading() {
  return (
    <SkeletonRegion label="Loading your week" className={TOOLBAR_PAGE_FRAME}>
      <div className="flex min-h-9 flex-wrap items-center gap-2 md:gap-x-3">
        <Skeleton className="h-7 w-24 max-lg:hidden lg:mr-1" />
        <Skeleton className="h-9 basis-full md:w-76 md:basis-auto" />
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
        <Card rows={DAYS} />
        <Card rows={PROJECTS} />
      </div>
    </SkeletonRegion>
  );
}

/** A card's head, column header row and `rows` rows. */
function Card({ rows }: { rows: number }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
      <div className="flex min-h-12 items-center border-b px-4">
        <Skeleton className="h-6 w-32" />
      </div>
      <div className="h-10 border-b bg-muted/50" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-11 items-center justify-between gap-4 border-b px-4 last:border-0">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}
