import { cn } from "@/lib/utils";

/** The page frame every screen uses: centered, at most 72rem wide, 16px of padding below 768px and 24px above. */
export function PageContainer({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:p-6", className)} {...props} />;
}

/** The one h1 of a page, with the page's primary action on the right. */
export function PageHeader({ title, actions }: { title: string; actions?: React.ReactNode }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-4">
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

/** The calendar toolbar's shape: the h1 (for screen readers only below 1024px when controls sit beside it), then the page's controls on one row. */
export function PageToolbar({ title, className, children, ...props }: React.ComponentProps<"div"> & { title: string }) {
  return (
    <div data-ux="page-toolbar" className={cn("flex min-h-9 flex-wrap items-center gap-2 md:gap-x-3", className)} {...props}>
      <h1 className="sr-only text-lg font-semibold tracking-tight only:not-sr-only lg:not-sr-only lg:mr-1">{title}</h1>
      {children}
    </div>
  );
}
