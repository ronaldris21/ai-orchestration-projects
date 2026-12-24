import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/** The surface under a catalog table. It is a container, so the table can re-flow on the card's width. */
export function CatalogCard({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("@container overflow-hidden rounded-lg border bg-card shadow-xs", className)} {...props} />;
}

/** Name and actions: the whole table of Clients and Tags. Long names truncate instead of widening the page. */
export function NameTable({ canManage, children }: { canManage: boolean; children: React.ReactNode }) {
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead className="px-4">Name</TableHead>
          {canManage && (
            <TableHead className="w-24 px-4">
              <span className="sr-only">Actions</span>
            </TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>{children}</TableBody>
    </Table>
  );
}
