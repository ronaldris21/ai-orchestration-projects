import { BAR_FRAME } from "@/components/layout/page";
import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** The frame of screens that render their own h1 (`sm:p-6`); PageContainer's frame switches at `md`. */
const SCREEN_FRAME = "mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6";
const PAGE_CONTAINER_FRAME = "mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:p-6";
const BAR_PAGE_FRAME = cn("mx-auto flex w-full max-w-6xl flex-col p-4", BAR_FRAME);

const FRAMES = { container: PAGE_CONTAINER_FRAME, screen: SCREEN_FRAME, bar: BAR_PAGE_FRAME };

type PageSkeletonProps = {
  label: string;
  /** `container` matches PageContainer plus PageHeader (a 40px title row), `bar` PageContainer plus PageBar; `screen` matches the screens that render their own h1. */
  frame?: "container" | "screen" | "bar";
  className?: string;
  children?: React.ReactNode;
};

/** A screen-sized loading state: the page frame, a title block, then the screen's own blocks. Heights match the loaded page so nothing moves on reveal. */
export function PageSkeleton({ label, frame = "screen", className, children }: PageSkeletonProps) {
  return (
    <SkeletonRegion label={label} className={cn(FRAMES[frame], className)}>
      {frame === "bar" ? (
        <div className="flex h-9 items-center">
          <Skeleton className="h-5 w-32" />
        </div>
      ) : frame === "container" ? (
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

/** A filter, a search box and (optionally) an add form: the toolbar above a list screen. It re-flows on its own width, like the real one. */
export function ToolbarSkeleton({ withAdd = true }: { withAdd?: boolean }) {
  return (
    <div className="@container">
      <div className="flex flex-wrap items-start gap-3 @[740px]:flex-nowrap">
        <div className="flex min-w-0 flex-wrap gap-3 @[740px]:flex-1">
          <Skeleton className="h-9 w-full @[480px]:w-36" />
          <Skeleton className="h-9 min-w-60 flex-1 basis-60 @[740px]:max-w-72" />
        </div>
        {withAdd && <Skeleton className="h-9 w-full @[740px]:w-80" />}
      </div>
    </div>
  );
}

/** A bordered list: a 40px column header row and `rows` 44px rows. */
export function ListCardSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
      <div className="h-10 border-b bg-muted/50" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-11 items-center justify-between gap-4 border-b px-4 last:border-0">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-12" />
        </div>
      ))}
    </div>
  );
}
