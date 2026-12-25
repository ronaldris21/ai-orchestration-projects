import { DollarSign } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** `submits`: until the page is ready, a press submits the form around the button, which React keeps and runs later. */
export function BillableToggle({ billable, onToggle, submits }: { billable: boolean; onToggle: () => void; submits?: boolean }) {
  return (
    <Button
      type={submits ? "submit" : "button"}
      variant="ghost"
      size="icon-lg"
      aria-label="Billable"
      aria-pressed={billable}
      title={billable ? "Billable" : "Non-billable"}
      onClick={(e) => {
        e.preventDefault(); // a ready page takes the press here, not through the form
        onToggle();
      }}
      className={cn("text-muted-foreground", billable && "bg-accent text-accent-foreground")}
    >
      <DollarSign className="size-5" />
    </Button>
  );
}
