import { DollarSign } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function BillableToggle({ billable, onToggle }: { billable: boolean; onToggle: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-lg"
      aria-label="Billable"
      aria-pressed={billable}
      title={billable ? "Billable" : "Non-billable"}
      onClick={onToggle}
      className={cn("text-muted-foreground", billable && "bg-accent text-accent-foreground")}
    >
      <DollarSign className="size-5" />
    </Button>
  );
}
