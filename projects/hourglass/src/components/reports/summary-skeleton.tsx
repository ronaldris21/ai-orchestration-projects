import { Skeleton, SkeletonRegion } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Each field's label and control widths, and its cell on the two-column grid below `lg`. */
const FIELDS = [
  { cell: "col-span-2 lg:col-auto", label: "w-20", control: "lg:w-36" },
  { cell: "", label: "w-10", control: "lg:w-40" },
  { cell: "", label: "w-6", control: "lg:w-40" },
  { cell: "", label: "w-16", control: "lg:w-36" },
  { cell: "", label: "w-16", control: "lg:w-36" },
];
/** The filter bar's four menus, its billable select, its description box and the export button at its end. */
const FILTERS = ["w-24", "w-24", "w-24", "w-20", "w-32", "min-w-60 flex-1 lg:max-w-80", "ml-auto w-31"];
const TABLE_ROWS = 6;

/** The report controls and the totals, which every report starts with. */
function ControlsSkeleton({ fields }: { fields: typeof FIELDS }) {
  return (
    <>
      <div data-testid="summary-filters" className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-4 lg:flex lg:flex-wrap lg:items-end">
          {fields.map((field, i) => (
            <div key={i} className={cn("flex min-w-0 flex-col gap-1.5", field.cell)}>
              <div className="flex h-5 items-center">
                <Skeleton className={cn("h-4", field.label)} />
              </div>
              <Skeleton className={cn("h-9", field.control)} />
            </div>
          ))}
        </div>
        <FilterBarSkeleton />
      </div>
      <div data-testid="summary-totals" className="flex flex-wrap gap-x-12 gap-y-4 rounded-lg border bg-card p-4 shadow-xs">
        {[0, 1].map((i) => (
          <div key={i}>
            <Skeleton className="h-4 w-10" />
            <Skeleton className="mt-0 h-7 w-24" />
          </div>
        ))}
      </div>
    </>
  );
}

/** The Detailed report before its data arrives: the controls without the grouping selects, then the table. */
export function DetailedSkeleton() {
  return (
    <SkeletonRegion label="Loading the detailed report" className="flex flex-col gap-6">
      <ControlsSkeleton fields={FIELDS.slice(0, 3)} />
      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <div className="h-10 border-b bg-muted/50" />
        {Array.from({ length: TABLE_ROWS }, (_, i) => (
          <div key={i} className="flex h-13 items-center justify-between gap-4 border-b px-4 last:border-0">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-24" />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}

/** The Summary report before its data arrives, at the loaded page's heights so the reveal moves nothing. The page's own title and tab row come from the layout. */
export function SummarySkeleton() {
  return (
    <SkeletonRegion label="Loading report" className="flex flex-col gap-6">
      <ControlsSkeleton fields={FIELDS} />
      <div className="h-72 rounded-lg border bg-card p-4 shadow-xs">
        <Skeleton className="h-full w-full" />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
        <div data-testid="summary-skeleton-table" className="overflow-hidden rounded-lg border bg-card shadow-xs">
          <div className="h-11 border-b bg-muted/50" />
          {Array.from({ length: TABLE_ROWS }, (_, i) => (
            <div key={i} className="flex h-11 items-center justify-between gap-4 border-b px-4 last:border-0">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-24" />
            </div>
          ))}
        </div>
        <div className="flex justify-center rounded-lg border bg-card p-4 shadow-xs">
          <Skeleton className="size-48 rounded-full" />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function FilterBarSkeleton() {
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((width, i) => (
          <Skeleton key={i} className={cn("h-9", width)} />
        ))}
      </div>
      <div className="h-4 lg:hidden" />
    </>
  );
}
