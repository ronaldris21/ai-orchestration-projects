import { cn } from "@/lib/utils";

/** A placeholder block of the final content's size. It pulses, and sits still under prefers-reduced-motion. */
export function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="skeleton" aria-hidden className={cn("animate-pulse rounded-md bg-muted motion-reduce:animate-none", className)} {...props} />;
}

type RegionProps = { label: string } & Omit<React.ComponentProps<"div">, "aria-label">;

/** One loading screen: announced as "loading" and held back for 200ms so a fast load never flashes it (the reveal is in globals.css). */
export function SkeletonRegion({ label, className, children, ...props }: RegionProps) {
  return (
    <div role="status" aria-busy="true" data-testid="loading-skeleton" className={cn("skeleton-region", className)} {...props}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
