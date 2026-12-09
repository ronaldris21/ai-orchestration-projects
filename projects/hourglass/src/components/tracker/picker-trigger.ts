import { cn } from "@/lib/utils";

const base =
  "inline-flex min-w-0 items-center gap-1.5 rounded-md text-sm outline-none transition-colors duration-(--duration-fast) hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-expanded:bg-accent disabled:opacity-50";

/** The look shared by the project and tag buttons. `bar` is 40px tall like the timer bar's controls; `row` is 32px. */
export function pickerTrigger(variant: "bar" | "row", empty: boolean, barClass = ""): string {
  return cn(base, variant === "bar" ? `h-10 px-2.5 ${barClass}` : "h-8 max-w-full px-2", empty && "text-muted-foreground");
}
