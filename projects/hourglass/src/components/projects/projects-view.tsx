"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { archiveProjectAction, restoreProjectAction } from "@/app/(app)/projects/actions";
import { CatalogCard } from "@/components/catalog/catalog-card";
import { CatalogEmpty } from "@/components/catalog/catalog-empty";
import { CatalogToolbar } from "@/components/catalog/catalog-toolbar";
import { RowActions } from "@/components/catalog/row-actions";
import { useRowAction } from "@/components/catalog/use-catalog-row";
import { useListFilters } from "@/components/catalog/use-list-filters";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { ArchiveStatus } from "@/server/catalog-common";
import { ProjectDialog, type ClientOption, type EditableProject } from "./project-dialog";

export type ProjectRowData = EditableProject & { clientName: string | null; archived: boolean };

type Props = { projects: ProjectRowData[]; clients: ClientOption[]; status: ArchiveStatus; search: string; canManage: boolean };

/** Projects page: status filter, live search, create/edit dialog, archive/restore. Members get a read-only list. */
export function ProjectsView({ projects, clients, status, search, canManage }: Props) {
  const filters = useListFilters(search);
  const [dialog, setDialog] = useState<{ open: boolean; project?: EditableProject }>({ open: false });
  const openCreate = () => setDialog({ open: true });

  return (
    <PageContainer>
      <PageHeader
        title="Projects"
        actions={
          canManage && (
            <Button size="lg" onClick={openCreate}>
              <Plus /> Create project
            </Button>
          )
        }
      />
      <CatalogToolbar noun="projects" status={status} filters={filters} />
      {!canManage && <p className="-mt-3 text-sm text-muted-foreground">Only workspace owners and admins can create or change projects.</p>}

      {projects.length === 0 ? (
        <CatalogEmpty
          noun="projects"
          status={status}
          search={search}
          filters={filters}
          first={{
            description: canManage ? "Projects group your time entries, optionally under a client." : "An owner or admin of this workspace can create projects.",
            action: canManage ? (
              <Button onClick={openCreate}>
                <Plus /> Create your first project
              </Button>
            ) : undefined,
          }}
        />
      ) : (
        <CatalogCard>
          <Table className="table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="px-4">Name</TableHead>
                <TableHead className="hidden w-[28%] px-4 @[580px]:table-cell">Client</TableHead>
                <TableHead className="hidden w-30 px-4 @[580px]:table-cell">Billable</TableHead>
                {canManage && (
                  <TableHead className="w-24 px-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {projects.map((p) => (
                <ProjectRow key={p.id} project={p} canManage={canManage} showArchivedTag={status === "all"} onEdit={() => setDialog({ open: true, project: p })} />
              ))}
            </TableBody>
          </Table>
        </CatalogCard>
      )}

      {canManage && (
        <ProjectDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} clients={clients} project={dialog.project} />
      )}
    </PageContainer>
  );
}

function ProjectRow({ project, canManage, showArchivedTag, onEdit }: { project: ProjectRowData; canManage: boolean; showArchivedTag: boolean; onEdit: () => void }) {
  const { error, pending, run } = useRowAction();
  const client = project.clientName ?? "No client";
  const billable = project.billableByDefault ? "Billable" : "Non-billable";

  return (
    <TableRow data-testid="project-row" aria-busy={pending || undefined}>
      <TableCell className="px-4 py-1.5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <span aria-hidden data-testid="project-color" data-color={project.color} className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
            <span className="truncate" title={project.name}>
              {project.name}
            </span>
            {showArchivedTag && project.archived && <Badge>Archived</Badge>}
          </span>
          <span className="truncate pl-[18px] text-xs text-muted-foreground @[580px]:hidden">
            {client} · {billable}
          </span>
          <FieldError message={error} />
        </div>
      </TableCell>
      <TableCell className="hidden truncate px-4 py-1.5 text-muted-foreground @[580px]:table-cell">{client}</TableCell>
      <TableCell className={cn("hidden px-4 py-1.5 @[580px]:table-cell", !project.billableByDefault && "text-muted-foreground")}>{billable}</TableCell>
      {canManage && (
        <TableCell className="px-4 py-1.5">
          <RowActions
            name={project.name}
            archived={project.archived}
            editLabel="Edit"
            onEdit={onEdit}
            editInMenu
            onArchive={() => run({ tried: `archive ${project.name}`, done: `${project.name} was archived` }, () => archiveProjectAction(project.id))}
            onRestore={() => run({ tried: `restore ${project.name}`, done: `${project.name} was restored` }, () => restoreProjectAction(project.id))}
          />
        </TableCell>
      )}
    </TableRow>
  );
}
