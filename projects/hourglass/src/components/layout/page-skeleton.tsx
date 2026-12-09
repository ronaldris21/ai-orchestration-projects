import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** The frame the catalog, team, settings and profile screens use. The tracker and placeholder pages use PageContainer's (`md:p-6`). */
export const SCREEN_FRAME = "mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6";
const PAGE_CONTAINER_FRAME = "mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:p-6";

type PageSkeletonProps = {
  label: string;
  /** `container` matches PageContainer plus PageHeader (a 40px title row); `screen` matches the screens that render their own h1. */
  frame?: "container" | "screen";
  className?: string;
  children?: React.ReactNode;
};

/** A screen-sized loading state: the page frame, a title block, then the screen's own blocks. Heights match the loaded page so nothing moves on reveal. */
export function PageSkeleton({ label, frame = "screen", className, children }: PageSkeletonProps) {
  return (
    <SkeletonRegion label={label} className={cn(frame === "container" ? PAGE_CONTAINER_FRAME : SCREEN_FRAME, className)}>
      {frame === "container" ? (
        <div className="flex min-h-10 items-center">
          <Skeleton className="h-8 w-44" />
        </div>
      ) : (
        <Skeleton className="h-8 w-40" />
      )}
      {children}
    </SkeletonRegion>
  );
}

/** Filter, search and the add form of the Clients, Projects and Tags screens. */
export function ToolbarSkeleton() {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Skeleton className="h-9 w-36" />
        <Skeleton className="h-9 sm:w-64" />
      </div>
      <Skeleton className="h-9 md:w-72" />
    </div>
  );
}

/** A bordered list: a header strip, a column header row and `rows` 49px rows. */
export function ListCardSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-background">
      <div className="border-b bg-muted/60 px-4 py-2">
        <Skeleton className="h-4 w-16" />
      </div>
      <div className="h-[45px] border-b bg-muted/50" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-[49px] items-center justify-between gap-4 border-b px-4 last:border-0">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-12" />
        </div>
      ))}
    </div>
  );
}
