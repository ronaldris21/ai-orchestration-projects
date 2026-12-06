import { cn } from "@/lib/utils";

type Props = {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
  "data-testid"?: string;
};

/** One look for "nothing here yet": a title, a sentence of help and at most one action. */
export function EmptyState({ title, description, action, className, ...rest }: Props) {
  return (
    <div data-testid={rest["data-testid"]} className={cn("flex flex-col items-center gap-2 px-4 py-12 text-center", className)}>
      {title && <p className="text-base font-medium text-foreground">{title}</p>}
      {description && <p className="max-w-prose text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
