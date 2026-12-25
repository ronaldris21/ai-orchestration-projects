import { Plus, Search } from "lucide-react";
import type { ListFilters } from "@/components/catalog/use-list-filters";
import { PageToolbar } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { orderParams, type ProjectOrder, type ProjectSort, type SortDir } from "@/lib/projects-list";
import type { ArchiveStatus } from "@/server/catalog-common";

export type ProjectFilter = { status: ArchiveStatus; search: string; client: string };

const STATUS_LABELS: Record<ArchiveStatus, string> = { active: "Active", archived: "Archived", all: "All" };

const ORDERS: [value: `${ProjectSort}-${SortDir}`, label: string][] = [
  ["name-asc", "Name A–Z"],
  ["name-desc", "Name Z–A"],
  ["client-asc", "Client A–Z"],
  ["client-desc", "Client Z–A"],
  ["tracked-desc", "Most tracked"],
  ["tracked-asc", "Least tracked"],
];

type Props = {
  filter: ProjectFilter;
  order: ProjectOrder;
  clients: { id: string; name: string }[];
  /** How many projects the filters leave. */
  count: number;
  filters: ListFilters;
  canManage: boolean;
  onCreate: () => void;
  searchRef: React.Ref<HTMLInputElement>;
  createRef: React.Ref<HTMLButtonElement>;
  /** The workspace has no projects: the title alone, since the empty state holds the one action. */
  bare: boolean;
};

function countLabel(count: number, narrowed: boolean): string {
  const noun = count === 1 ? "project" : "projects";
  return narrowed ? `${count} ${noun} ${count === 1 ? "matches" : "match"}` : `${count} ${noun}`;
}

function Selects({ filter, order, clients, filters }: Pick<Props, "filter" | "order" | "clients" | "filters">) {
  return (
    <div className="flex min-w-0 basis-full gap-2 md:basis-auto">
      <NativeSelect aria-label="Filter projects by status" value={filter.status} onChange={(e) => filters.setStatus(e.target.value as ArchiveStatus)} className="min-w-0 flex-1 md:flex-none">
        {Object.entries(STATUS_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect aria-label="Filter projects by client" value={filter.client} onChange={(e) => filters.setParams({ client: e.target.value || null })} className="min-w-0 flex-1 md:max-w-44 md:flex-none">
        <option value="">All clients</option>
        <option value="none">No client</option>
        {clients.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </NativeSelect>
      {/* The column headers sort a wide table; a narrow one sorts from here. 762px of page is 760px of table card. */}
      <NativeSelect
        aria-label="Sort projects"
        value={`${order.sort}-${order.dir}`}
        onChange={(e) => {
          const [sort, dir] = e.target.value.split("-") as [ProjectSort, SortDir];
          filters.setParams(orderParams({ sort, dir }));
        }}
        className="min-w-0 flex-1 @[762px]:hidden"
      >
        {ORDERS.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/** One row on a desktop: title with how many match, search, filters, Create. On a phone the title and the filters take rows of their own. */
export function ProjectsToolbar(props: Props) {
  const { filter, filters, count, canManage, onCreate, searchRef, createRef, bare } = props;
  if (bare) return <PageToolbar title="Projects" />;
  return (
    <PageToolbar title="Projects" count={count}>
      <div className="relative min-w-0 flex-1 basis-40 md:max-w-56">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input ref={searchRef} type="search" aria-label="Search projects" placeholder="Search by name" value={filters.query} onChange={(e) => filters.setQuery(e.target.value)} className="pl-9" />
      </div>
      {canManage && (
        <Button ref={createRef} size="lg" className="h-9 md:order-last md:ml-auto" onClick={onCreate}>
          <Plus /> Create project
        </Button>
      )}
      <Selects {...props} />
      {/* The title shows the number; this says it, and whether it is a filtered one, when it changes. */}
      <p aria-live="polite" className="sr-only">
        {countLabel(count, Boolean(filter.search.trim() || filter.client))}
      </p>
      {!canManage && <p className="basis-full text-xs text-muted-foreground">Only workspace owners and admins can create or change projects. Tracked shows your own time.</p>}
    </PageToolbar>
  );
}
