import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TableHead } from "@/components/ui/table";
import { cn } from "@/lib/utils";

type Props = {
  label: string;
  /** The direction this column sorts in, or null when another column does. */
  dir: "asc" | "desc" | null;
  onSort: () => void;
  align?: "left" | "right";
  className?: string;
};

/** A column header that sorts its table: the whole label is one button, and aria-sort says the direction. */
export function SortHeader({ label, dir, onSort, align = "left", className }: Props) {
  const Icon = dir === "asc" ? ArrowUp : dir === "desc" ? ArrowDown : ArrowUpDown;
  return (
    <TableHead aria-sort={dir === null ? undefined : dir === "asc" ? "ascending" : "descending"} className={cn(align === "right" && "text-right", className)}>
      <Button variant="ghost" size="xs" onClick={onSort} className={cn("text-muted-foreground", align === "right" ? "-mr-2" : "-ml-2", dir && "text-foreground")}>
        {label}
        <Icon aria-hidden className={cn(!dir && "opacity-50")} />
      </Button>
    </TableHead>
  );
}
