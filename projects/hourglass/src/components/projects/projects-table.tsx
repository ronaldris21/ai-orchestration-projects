"use client";

import { CatalogCard } from "@/components/catalog/catalog-card";
import { RowActions } from "@/components/catalog/row-actions";
import { SortHeader } from "@/components/catalog/sort-header";
import { useRowAction } from "@/components/catalog/use-catalog-row";
import { Badge } from "@/components/ui/badge";
import { FieldError } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useFormat } from "@/lib/format/provider";
import { nextSort, type ProjectSort, type SortKey } from "@/components/projects/projects-list";
import { cn } from "@/lib/utils";
import type { EditableProject } from "./project-dialog";

export type ProjectRowData = EditableProject & { clientName: string | null; archived: boolean; trackedSeconds: number };
type Result = { ok: true } | { ok: false; message: string };

export type RowHandlers = {
  onEdit: (project: ProjectRowData) => void;
  onArchive: (project: ProjectRowData) => Promise<Result>;
  onRestore: (project: ProjectRowData) => Promise<Result>;
};

type Props = RowHandlers & {
  projects: ProjectRowData[];
  sort: ProjectSort;
  onSort: (sort: ProjectSort) => void;
  canManage: boolean;
  showArchivedTag: boolean;
};

/** The list itself. It re-flows on its own width: client and billable move under the name; tracked time always shows. */
export function ProjectsTable({ projects, sort, onSort, ...row }: Props) {
  const header = (key: SortKey, label: string) => ({ label, dir: sort.key === key ? sort.dir : null, onSort: () => onSort(nextSort(sort, key)) });
  return (
    <CatalogCard data-ux="data">
      <Table className="table-fixed">
        <TableHeader>
          <TableRow>
            <SortHeader {...header("name", "Name")} className="px-4" />
            <SortHeader {...header("client", "Client")} className="hidden w-[24%] px-4 @[580px]:table-cell" />
            <TableHead className="hidden w-30 px-4 @[580px]:table-cell">Billable</TableHead>
            <SortHeader {...header("tracked", "Tracked")} align="right" className="w-28 px-3" />
            {row.canManage && (
              <TableHead className="w-14 px-2 @[580px]:w-24">
                <span className="sr-only">Actions</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {projects.map((p) => (
            <ProjectRow key={p.id} project={p} {...row} />
          ))}
        </TableBody>
      </Table>
    </CatalogCard>
  );
}

type RowProps = RowHandlers & { project: ProjectRowData; canManage: boolean; showArchivedTag: boolean };

function ProjectRow({ project, canManage, showArchivedTag, onEdit, onArchive, onRestore }: RowProps) {
  const fmt = useFormat();
  const { error, pending, run } = useRowAction();
  const client = project.clientName ?? "No client";
  const billable = project.billableByDefault ? "Billable" : "Non-billable";

  return (
    <TableRow data-testid="project-row" data-item-id={project.id} aria-busy={pending || undefined}>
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
      <TableCell className="hidden truncate px-4 py-1.5 text-muted-foreground @[580px]:table-cell" title={client}>
        {client}
      </TableCell>
      <TableCell className={cn("hidden px-4 py-1.5 @[580px]:table-cell", !project.billableByDefault && "text-muted-foreground")}>{billable}</TableCell>
      <TableCell data-testid="project-tracked" className={cn("px-3 py-1.5 text-right tabular-nums", project.trackedSeconds === 0 && "text-muted-foreground")}>
        {project.trackedSeconds === 0 ? "No time" : fmt.duration(project.trackedSeconds)}
      </TableCell>
      {canManage && (
        <TableCell className="px-2 py-1.5">
          <RowActions
            name={project.name}
            archived={project.archived}
            editLabel="Edit"
            onEdit={() => onEdit(project)}
            editInMenu
            pencilClassName="@max-[580px]:hidden"
            onArchive={() => run(() => onArchive(project))}
            onRestore={() => run(() => onRestore(project))}
          />
        </TableCell>
      )}
    </TableRow>
  );
}
