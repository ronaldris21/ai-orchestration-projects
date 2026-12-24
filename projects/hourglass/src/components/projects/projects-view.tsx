"use client";

import { Plus } from "lucide-react";
import { useRef, useState } from "react";
import { restoreProjectAction } from "@/app/(app)/projects/actions";
import { CatalogCard } from "@/components/catalog/catalog-card";
import { CatalogEmpty } from "@/components/catalog/catalog-empty";
import { CatalogToolbar } from "@/components/catalog/catalog-toolbar";
import { useListFilters, type ListFilters } from "@/components/catalog/use-list-filters";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { NativeSelect } from "@/components/ui/input";
import { NoticeBar, useNotice, type Notice } from "@/components/ui/notice";
import { parseProjectOrder, type ProjectOrder } from "@/components/projects/list-sort";
import { cn } from "@/lib/utils";
import type { ArchiveStatus } from "@/server/catalog-common";
import { ProjectDialog, type ClientOption } from "./project-dialog";
import { ProjectTable, type ProjectRowData } from "./project-table";

export type { ProjectRowData };

type Props = {
  projects: ProjectRowData[];
  /** The clients a project can be given in the dialog. */
  clients: ClientOption[];
  /** Every client, archived ones too, to filter by. */
  filterClients: ClientOption[];
  /** "" for all clients, "none" for projects without one, else a client's id. */
  client: string;
  order: ProjectOrder;
  status: ArchiveStatus;
  search: string;
  canManage: boolean;
};

const SORT_CHOICES = [
  ["name:asc", "Name, A to Z"],
  ["name:desc", "Name, Z to A"],
  ["client:asc", "Client, A to Z"],
  ["client:desc", "Client, Z to A"],
  ["tracked:desc", "Most tracked"],
  ["tracked:asc", "Least tracked"],
] as const;

function orderParams({ sort, dir }: ProjectOrder) {
  const plain = sort === "name" && dir === "asc";
  return { sort: plain ? null : sort, dir: plain ? null : dir };
}

/** The create and edit dialog's state, and where focus goes when it closes. */
function useProjectDialog() {
  const [dialog, setDialog] = useState<{ open: boolean; project?: ProjectRowData }>({ open: false });
  const createRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  return {
    dialog,
    createRef,
    openCreate() {
      opener.current = null;
      setDialog({ open: true });
    },
    openEdit(project: ProjectRowData, from: HTMLElement | null) {
      opener.current = from;
      setDialog({ open: true, project });
    },
    setOpen: (open: boolean) => setDialog((d) => ({ ...d, open })),
    // The first project's button leaves with the empty state, so creating ends on the one in the title row.
    finalFocus: () => (opener.current?.isConnected ? opener.current : createRef.current),
  };
}

/** What a row's archive and restore say, with the way back. */
function rowNotices(show: (notice: Notice) => void) {
  const restored = (p: ProjectRowData) => show({ text: `“${p.name}” restored.`, focus: true });
  async function undo(p: ProjectRowData) {
    const result = await restoreProjectAction(p.id);
    if (result.ok) restored(p);
    else show({ text: result.message, failed: true, focus: true });
  }
  return {
    onRestored: restored,
    onArchived: (p: ProjectRowData) => show({ text: `“${p.name}” archived.`, focus: true, action: { label: "Undo", run: () => void undo(p) } }),
  };
}

/** Projects: what each one has taken, filtered and sorted from the URL. Members get a read-only list. */
export function ProjectsView({ projects, clients, filterClients, client, order, status, search, canManage }: Props) {
  const filters = useListFilters(search);
  const { dialog, createRef, openCreate, openEdit, setOpen, finalFocus } = useProjectDialog();
  const { notice, show, dismiss } = useNotice();
  const sortBy = (next: ProjectOrder) => filters.setParams(orderParams(next));

  return (
    <PageContainer className="gap-4">
      <PageHeader
        title="Projects"
        actions={
          canManage && (
            <Button ref={createRef} size="lg" onClick={openCreate}>
              <Plus /> Create project
            </Button>
          )
        }
      />
      <ProjectToolbar status={status} filters={filters} client={client} clients={filterClients} order={order} onSort={sortBy} count={matching(projects.length, search, client, status)} />
      {!canManage && <p className="-mt-2 text-sm text-muted-foreground">Only workspace owners and admins can create or change projects. Tracked shows your own time.</p>}

      {projects.length === 0 ? (
        <NoProjects status={status} search={search} client={client} filters={filters} canManage={canManage} onCreate={openCreate} />
      ) : (
        <CatalogCard data-ux="data" aria-busy={filters.pending || undefined} className={cn("transition-opacity duration-(--duration-base)", filters.pending && "opacity-60")}>
          <ProjectTable projects={projects} canManage={canManage} showArchivedTag={status === "all"} order={order} onSort={sortBy} onEdit={openEdit} {...rowNotices(show)} />
        </CatalogCard>
      )}

      {canManage && (
        <ProjectDialog open={dialog.open} onOpenChange={setOpen} clients={clients} project={dialog.project} onSaved={(text) => show({ text })} finalFocus={finalFocus} />
      )}
      <NoticeBar notice={notice} onDismiss={dismiss} />
    </PageContainer>
  );
}

/** "12 projects", or "3 projects match" once the list is narrowed. */
function matching(n: number, search: string, client: string, status: ArchiveStatus) {
  const narrowed = search.trim() !== "" || client !== "" || status !== "active";
  if (n === 1) return narrowed ? "1 project matches" : "1 project";
  return narrowed ? `${n} projects match` : `${n} projects`;
}

type ToolbarProps = {
  status: ArchiveStatus;
  filters: ListFilters;
  client: string;
  clients: ClientOption[];
  order: ProjectOrder;
  onSort: (order: ProjectOrder) => void;
  count: string;
};

/** Status, client and name filters, how many match, and the sort where the column headers that do it are hidden. */
function ProjectToolbar({ status, filters, client, clients, order, onSort, count }: ToolbarProps) {
  return (
    <CatalogToolbar noun="projects" status={status} filters={filters} extra={<ClientSelect value={client} clients={clients} onChange={(id) => filters.setParams({ client: id || null })} />}>
      <div className="@container/aside flex w-full items-center justify-between gap-3 @[740px]:w-auto">
        <NativeSelect
          aria-label="Sort projects"
          value={`${order.sort}:${order.dir}`}
          onChange={(e) => {
            const [sort, dir] = e.target.value.split(":");
            onSort(parseProjectOrder({ sort, dir }));
          }}
          className="@[640px]:hidden"
        >
          {SORT_CHOICES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
        <p role="status" className="ml-auto flex h-9 items-center text-sm whitespace-nowrap text-muted-foreground tabular-nums">
          {count}
        </p>
      </div>
    </CatalogToolbar>
  );
}

function ClientSelect({ value, clients, onChange }: { value: string; clients: ClientOption[]; onChange: (id: string) => void }) {
  return (
    <NativeSelect aria-label="Filter projects by client" value={value} onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1 basis-36 @[480px]:w-44 @[480px]:flex-none">
      <option value="">All clients</option>
      <option value="none">No client</option>
      {clients.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </NativeSelect>
  );
}

type NoProjectsProps = { status: ArchiveStatus; search: string; client: string; filters: ListFilters; canManage: boolean; onCreate: () => void };

function NoProjects({ status, search, client, filters, canManage, onCreate }: NoProjectsProps) {
  if (client) {
    return (
      <EmptyState
        bordered
        data-testid="projects-empty"
        title="No projects match these filters"
        description="Try another client, status or name."
        action={
          <Button
            variant="outline"
            onClick={() => {
              filters.clearSearch();
              filters.setParams({ client: null, status: null, q: null });
            }}
          >
            Clear filters
          </Button>
        }
      />
    );
  }
  return (
    <CatalogEmpty
      noun="projects"
      status={status}
      search={search}
      filters={filters}
      first={{
        description: canManage ? "Projects group your time entries, optionally under a client." : "An owner or admin of this workspace can create projects.",
        action: canManage ? (
          <Button onClick={onCreate}>
            <Plus /> Create your first project
          </Button>
        ) : undefined,
      }}
    />
  );
}
