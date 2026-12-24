"use client";

import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { archiveProjectAction, restoreProjectAction } from "@/app/(app)/projects/actions";
import { CatalogCard } from "@/components/catalog/catalog-card";
import { CatalogEmpty } from "@/components/catalog/catalog-empty";
import { CatalogToolbar } from "@/components/catalog/catalog-toolbar";
import { RowActions } from "@/components/catalog/row-actions";
import { useRowAction } from "@/components/catalog/use-catalog-row";
import { useListFilters, type ListFilters } from "@/components/catalog/use-list-filters";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { EntryToasts, useEntryToasts } from "@/components/tracker/entry-toasts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { FieldError, NativeSelect } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useFormat } from "@/lib/format/provider";
import { cn } from "@/lib/utils";
import type { ArchiveStatus } from "@/server/catalog-common";
import { ProjectDialog, type ClientOption, type EditableProject } from "./project-dialog";
import { firstDirection, NO_CLIENT, orderParams, parseOrder, type ProjectOrder, type ProjectSort } from "./project-list";

export type ProjectRowData = EditableProject & { clientName: string | null; archived: boolean; trackedSeconds: number };
export type ListedClient = ClientOption & { archived: boolean };

type Props = {
  projects: ProjectRowData[];
  clients: ListedClient[];
  status: ArchiveStatus;
  search: string;
  /** The client filter: "", "none" or a client's id. */
  client: string;
  order: ProjectOrder;
  canManage: boolean;
};

const SORT_CHOICES: { value: string; label: string }[] = [
  { value: "name:asc", label: "Name, A to Z" },
  { value: "name:desc", label: "Name, Z to A" },
  { value: "client:asc", label: "Client, A to Z" },
  { value: "client:desc", label: "Client, Z to A" },
  { value: "tracked:desc", label: "Most time" },
  { value: "tracked:asc", label: "Least time" },
];

/** A row that leaves the list takes its menu button with it; focus goes to the next row's, else to the search box. */
function useFocusAfterRemoval(projects: ProjectRowData[]) {
  const pending = useRef<{ gone: string; next: string | undefined } | null>(null);
  useEffect(() => {
    const move = pending.current;
    if (!move || projects.some((p) => p.id === move.gone)) return;
    pending.current = null;
    const button = move.next && document.querySelector<HTMLElement>(`[data-item-id="${move.next}"] [aria-label^="More actions"]`);
    const target = button || document.querySelector<HTMLElement>('input[aria-label="Search projects"]');
    // After the menu has handed focus back to the button that is about to be gone.
    requestAnimationFrame(() => target?.focus());
  }, [projects]);
  /** `null` calls it off: the row stayed. */
  return (id: string | null) => {
    const at = projects.findIndex((p) => p.id === id);
    pending.current = id ? { gone: id, next: (projects[at + 1] ?? projects[at - 1])?.id } : null;
  };
}

/** Archive and restore, each saying what happened; archiving can be undone from its message. */
function useArchiving(projects: ProjectRowData[], status: ArchiveStatus, push: ReturnType<typeof useEntryToasts>["push"]) {
  const leaving = useFocusAfterRemoval(projects);

  async function restore(project: ProjectRowData) {
    const r = await restoreProjectAction(project.id);
    if (r.ok) push({ kind: "info", text: `Restored ${project.name}.` });
    else push({ kind: "error", text: r.message });
    return r;
  }

  async function archive(project: ProjectRowData) {
    if (status === "active") leaving(project.id);
    const r = await archiveProjectAction(project.id);
    if (r.ok) push({ kind: "info", text: `Archived ${project.name}.`, undo: () => void restore(project) });
    else leaving(null);
    return r;
  }

  return { archive, restore };
}

/** Projects page: the list with each project's tracked time, sorting and filters in the URL, create/edit/archive/restore. */
export function ProjectsView({ projects, clients, status, search, client, order, canManage }: Props) {
  const filters = useListFilters(search);
  const [dialog, setDialog] = useState<{ open: boolean; project?: EditableProject }>({ open: false });
  const returnFocus = useRef<HTMLElement | null>(null);
  const { toasts, push, dismiss } = useEntryToasts();
  const { archive, restore } = useArchiving(projects, status, push);

  function openDialog(project?: EditableProject, from?: HTMLElement | null) {
    returnFocus.current = from ?? (document.activeElement as HTMLElement | null);
    setDialog({ open: true, project });
  }

  const offered = clients.filter((c) => !c.archived);

  return (
    <PageContainer className="gap-4">
      <PageHeader
        title="Projects"
        actions={
          canManage && (
            <Button size="lg" onClick={() => openDialog()}>
              <Plus /> Create project
            </Button>
          )
        }
      />
      <Toolbar status={status} filters={filters} clients={clients} client={client} order={order} count={projects.length} narrowed={Boolean(search.trim() || client)} />
      {!canManage && <p className="-mt-2 text-sm text-muted-foreground">Only workspace owners and admins can create or change projects.</p>}

      {projects.length === 0 ? (
        <Empty status={status} search={search} client={client} filters={filters} canManage={canManage} onCreate={() => openDialog()} />
      ) : (
        <CatalogCard data-ux="data">
          <Table className="table-fixed">
            <TableHeader>
              <TableRow>
                <SortHead sort="name" label="Name" order={order} filters={filters} className="px-3 @[580px]:px-4" />
                <SortHead sort="client" label="Client" order={order} filters={filters} className="hidden w-[24%] px-4 @[580px]:table-cell" />
                <TableHead className="hidden w-28 px-4 @[580px]:table-cell">Billable</TableHead>
                <SortHead sort="tracked" label={canManage ? "Tracked" : "Your time"} order={order} filters={filters} className="w-28 px-2 text-right @[580px]:w-36 @[580px]:px-4" />
                {canManage && (
                  <TableHead className="w-14 px-2 @[580px]:w-28 @[580px]:px-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {projects.map((p) => (
                <ProjectRow
                  key={p.id}
                  project={p}
                  canManage={canManage}
                  showArchivedTag={status === "all"}
                  onEdit={(from) => openDialog(p, from)}
                  onArchive={() => archive(p)}
                  onRestore={() => restore(p)}
                />
              ))}
            </TableBody>
          </Table>
        </CatalogCard>
      )}

      {canManage && (
        <ProjectDialog
          open={dialog.open}
          onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
          clients={offered}
          project={dialog.project}
          returnFocus={returnFocus}
          onSaved={(name, created) => push({ kind: "info", text: created ? `Created ${name}.` : `Saved ${name}.` })}
        />
      )}
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </PageContainer>
  );
}

type ToolbarProps = {
  status: ArchiveStatus;
  filters: ListFilters;
  clients: ListedClient[];
  client: string;
  order: ProjectOrder;
  count: number;
  narrowed: boolean;
};

function Toolbar({ status, filters, clients, client, order, count, narrowed }: ToolbarProps) {
  const noun = count === 1 ? "project" : "projects";
  return (
    <CatalogToolbar
      noun="projects"
      status={status}
      filters={filters}
      extra={
        <>
          <NativeSelect aria-label="Filter projects by client" value={client} onChange={(e) => filters.setParams({ client: e.target.value })} className="min-w-0 flex-1 basis-32 @[480px]:w-48 @[480px]:flex-none">
            <option value="">All clients</option>
            <option value={NO_CLIENT}>No client</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.archived ? `${c.name} (archived)` : c.name}
              </option>
            ))}
          </NativeSelect>
          {/* The column headers sort; this covers the widths where the Client column is folded away. */}
          <NativeSelect
            aria-label="Sort projects"
            value={`${order.sort}:${order.dir}`}
            onChange={(e) => {
              const [sort, dir] = e.target.value.split(":");
              filters.setParams(orderParams(parseOrder(sort, dir)));
            }}
            className="w-full @[480px]:w-40 @[580px]:hidden"
          >
            {SORT_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </NativeSelect>
        </>
      }
    >
      <p role="status" data-testid="project-count" className="text-sm text-muted-foreground tabular-nums @[740px]:leading-9">
        {narrowed ? `${count} ${noun} ${count === 1 ? "matches" : "match"}` : `${count} ${noun}`}
      </p>
    </CatalogToolbar>
  );
}

function SortHead({ sort, label, order, filters, className }: { sort: ProjectSort; label: string; order: ProjectOrder; filters: ListFilters; className?: string }) {
  const active = order.sort === sort;
  const next: ProjectOrder = { sort, dir: active ? (order.dir === "asc" ? "desc" : "asc") : firstDirection(sort) };
  const Arrow = order.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <TableHead className={className} aria-sort={active ? (order.dir === "asc" ? "ascending" : "descending") : undefined}>
      <button
        type="button"
        onClick={() => filters.setParams(orderParams(next))}
        className={cn(
          "inline-flex h-8 max-w-full items-center gap-1 rounded-sm font-medium outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          active && "text-foreground",
        )}
      >
        {label}
        <Arrow aria-hidden className={cn("size-3.5 shrink-0", !active && "invisible")} />
      </button>
    </TableHead>
  );
}

type EmptyProps = { status: ArchiveStatus; search: string; client: string; filters: ListFilters; canManage: boolean; onCreate: () => void };

function Empty({ status, search, client, filters, canManage, onCreate }: EmptyProps) {
  if (client) {
    return (
      <EmptyState
        bordered
        data-testid="projects-empty"
        title="No projects match these filters"
        description="Try another client, another name or the archived list."
        action={
          <Button variant="ghost" onClick={() => filters.clearAll(["client"])}>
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

type RowProps = {
  project: ProjectRowData;
  canManage: boolean;
  showArchivedTag: boolean;
  onEdit: (returnTo: HTMLElement | null) => void;
  onArchive: () => Promise<{ ok: true } | { ok: false; message: string }>;
  onRestore: () => Promise<{ ok: true } | { ok: false; message: string }>;
};

function ProjectRow({ project, canManage, showArchivedTag, onEdit, onArchive, onRestore }: RowProps) {
  const { error, pending, run } = useRowAction();
  const fmt = useFormat();
  const moreRef = useRef<HTMLButtonElement>(null);
  const client = project.clientName ?? "No client";
  const billable = project.billableByDefault ? "Billable" : "Non-billable";

  return (
    <TableRow data-testid="project-row" data-item-id={project.id} aria-busy={pending || undefined}>
      <TableCell className="px-3 py-1.5 whitespace-normal @[580px]:px-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 items-start gap-2 text-sm font-medium">
            <span aria-hidden data-testid="project-color" data-color={project.color} className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{project.name}</span>
            {showArchivedTag && project.archived && <Badge>Archived</Badge>}
          </span>
          <span className="pl-[18px] text-xs [overflow-wrap:anywhere] text-muted-foreground @[580px]:hidden">
            {client} · {billable}
          </span>
          <FieldError message={error} />
        </div>
      </TableCell>
      <TableCell className="hidden px-4 py-1.5 [overflow-wrap:anywhere] whitespace-normal text-muted-foreground @[580px]:table-cell">{client}</TableCell>
      <TableCell className={cn("hidden px-4 py-1.5 @[580px]:table-cell", !project.billableByDefault && "text-muted-foreground")}>{billable}</TableCell>
      <TableCell data-testid="project-tracked" className="px-2 py-1.5 text-right tabular-nums @[580px]:px-4">
        {project.trackedSeconds ? <span className="font-medium">{fmt.duration(project.trackedSeconds)}</span> : <span className="text-muted-foreground">No time</span>}
      </TableCell>
      {canManage && (
        <TableCell className="px-2 py-1.5 @[580px]:px-4">
          <RowActions
            moreRef={moreRef}
            name={project.name}
            archived={project.archived}
            editLabel="Edit"
            onEdit={() => onEdit(moreRef.current)}
            editInMenu
            pencilClassName="hidden @[580px]:inline-flex"
            onArchive={() => run(onArchive)}
            onRestore={() => run(onRestore)}
          />
        </TableCell>
      )}
    </TableRow>
  );
}
