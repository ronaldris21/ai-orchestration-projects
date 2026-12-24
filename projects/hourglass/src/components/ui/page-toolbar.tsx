import { cn } from "@/lib/utils";

type Props = React.ComponentProps<"div"> & {
  /** What the controls change, in one figure or sentence, on the right: a match count, a total. */
  figure?: React.ReactNode;
};

/** The one control block above a page's data, as on the calendar: controls on the left, the figure on the right. */
export function PageToolbar({ children, figure, className, ...props }: Props) {
  return (
    <div data-ux="page-toolbar" className={cn("flex flex-wrap items-center gap-2", className)} {...props}>
      {children}
      {figure && <div className="ml-auto flex items-baseline gap-2 text-sm whitespace-nowrap text-muted-foreground">{figure}</div>}
    </div>
  );
}
