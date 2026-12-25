import { cn } from "@/lib/utils";

/** The page frame every screen uses: centered, at most 72rem wide, 16px of padding below 768px and 24px above. */
export function PageContainer({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:p-6", className)} {...props} />;
}

/** The one h1 of a page, with the page's primary action on the right. */
export function PageHeader({ title, actions }: { title: string; actions?: React.ReactNode }) {
  return (
    <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {actions}
    </div>
  );
}

/** The frame of the list and report screens: the calendar's own padding, so the five read as one product. */
export const TOOLBAR_PAGE_FRAME = "@container mx-auto flex w-full max-w-6xl flex-col gap-3 p-3 md:p-4";

export function ToolbarPage({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn(TOOLBAR_PAGE_FRAME, className)} {...props} />;
}

/**
 * The toolbar's shape: the h1, then the page's controls on one row. A title with a count always shows, on a line of its
 * own on a phone; one without is for screen readers only below 1024px when controls sit beside it.
 */
export function PageToolbar({ title, count, className, children, ...props }: React.ComponentProps<"div"> & { title: string; count?: number }) {
  const counted = count !== undefined;
  return (
    <div className={cn("flex min-h-9 flex-wrap items-center gap-2 md:gap-x-3", className)} {...props}>
      <h1 className={cn("text-lg font-semibold tracking-tight lg:mr-1", counted ? "max-md:basis-full" : "sr-only only:not-sr-only lg:not-sr-only")}>
        {title}
        {counted && <span className="font-normal text-muted-foreground tabular-nums"> · {count}</span>}
      </h1>
      {children}
    </div>
  );
}
