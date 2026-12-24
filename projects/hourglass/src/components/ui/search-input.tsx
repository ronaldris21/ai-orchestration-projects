import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** The search field of a list: the icon inside an Input, which the caller labels. */
export function SearchInput({ wrapperClassName, className, ...props }: React.ComponentProps<typeof Input> & { wrapperClassName?: string }) {
  return (
    <div className={cn("relative", wrapperClassName)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input type="search" className={cn("pl-9", className)} {...props} />
    </div>
  );
}
