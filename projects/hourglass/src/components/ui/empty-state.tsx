import { cn } from "@/lib/utils";

type Props = {
  title?: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  /** Draws the card (border, surface, shadow) around the block, for an empty state that fills a page section. */
  bordered?: boolean;
  className?: string;
  "data-testid"?: string;
};

/** One look for "nothing here yet": a title, a sentence of help and at most one action. */
export function EmptyState({ title, description, action, bordered, className, ...rest }: Props) {
  return (
    <div
      data-testid={rest["data-testid"]}
      className={cn("flex flex-col items-center gap-2 px-4 py-12 text-center", bordered && "rounded-lg border bg-card shadow-xs", className)}
    >
      {title && <p className="text-base font-medium text-foreground">{title}</p>}
      {description && <p className="max-w-prose text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
