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
