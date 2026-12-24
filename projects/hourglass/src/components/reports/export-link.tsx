import { Download } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** A plain link: the route answers with an attachment, so the browser saves the file and the report stays on screen. */
export function ExportLink({ report, query }: { report: "summary" | "detailed" | "weekly"; query: string }) {
  return (
    <a href={`/reports/export?report=${report}&${query}`} className={cn(buttonVariants({ variant: "outline" }), "ml-auto")}>
      <Download aria-hidden />
      Export CSV
    </a>
  );
}
