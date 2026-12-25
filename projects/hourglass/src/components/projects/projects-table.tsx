"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { CatalogCard } from "@/components/catalog/catalog-card";
import { RowActions } from "@/components/catalog/row-actions";
import { useRowAction } from "@/components/catalog/use-catalog-row";
import { Badge } from "@/components/ui/badge";
import { FieldError } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useFormat } from "@/lib/format/provider";
import { defaultDir, type ProjectOrder, type ProjectSort } from "@/lib/projects-list";
import { cn } from "@/lib/utils";
import type { EditableProject } from "./project-dialog";

export type ProjectRowData = EditableProject & { clientName: string | null; archived: boolean; trackedSeconds: number };

export type RowHandlers = {
  onEdit: (project: ProjectRowData) => void;
  archive: (project: ProjectRowData) => Promise<{ ok: true } | { ok: false; message: string }>;
  onArchived: (project: ProjectRowData) => void;
  restore: (project: ProjectRowData) => Promise<{ ok: true } | { ok: false; message: string }>;
  onRestored: (project: ProjectRowData) => void;
};

type Props = { projects: ProjectRowData[]; order: ProjectOrder; onSort: (order: ProjectOrder) => void; canManage: boolean; showArchivedTag: boolean; handlers: RowHandlers };

type HeadProps = { column: ProjectSort; label: string; order: ProjectOrder; onSort: Props["onSort"]; className?: string };

/** A column header that sorts by its column, and reverses on a second press. */
function SortHead({ column, label, order, onSort, className }: HeadProps) {
  const active = order.sort === column;
  const Arrow = !active ? ArrowUpDown : order.dir === "asc" ? ArrowUp : ArrowDown;
  const next = active ? (order.dir === "asc" ? "desc" : "asc") : defaultDir(column);
  return (
    <TableHead aria-sort={active ? (order.dir === "asc" ? "ascending" : "descending") : undefined} className={cn("px-3 @[760px]:px-4", className)}>
      <button
        type="button"
        onClick={() => onSort({ sort: column, dir: next })}
        className={cn(
          "-mx-1 hidden h-7 items-center gap-1 rounded-sm px-1 outline-none @[760px]:inline-flex hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          active && "text-foreground",
        )}
      >
        {label}
        <Arrow className={cn("size-3.5", !active && "opacity-50")} aria-hidden />
      </button>
      {/* A narrow table has no client column, so it sorts from the toolbar's select alone. */}
      <span className="@[760px]:hidden">{label}</span>
    </TableHead>
  );
}

export function ProjectsTable({ projects, order, onSort, canManage, showArchivedTag, handlers }: Props) {
  const head = { order, onSort };
  return (
    <CatalogCard>
      <Table className="table-fixed">
        <TableHeader>
          <TableRow>
            <SortHead {...head} column="name" label="Name" />
            <SortHead {...head} column="client" label="Client" className="hidden w-[24%] @[760px]:table-cell" />
            <TableHead className="hidden w-28 px-4 @[760px]:table-cell">Billable</TableHead>
            <SortHead {...head} column="tracked" label="Tracked" className="w-22 px-2 text-right @[760px]:w-32" />
            {canManage && (
              <TableHead className="w-12 px-1 @[760px]:w-28 @[760px]:px-4">
                <span className="sr-only">Actions</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {projects.map((p) => (
            <ProjectRow key={p.id} project={p} canManage={canManage} showArchivedTag={showArchivedTag} handlers={handlers} />
          ))}
        </TableBody>
      </Table>
    </CatalogCard>
  );
}

const clientLabel = (project: ProjectRowData) => project.clientName ?? "No client";
const billingLabel = (project: ProjectRowData) => (project.billableByDefault ? "Billable" : "Non-billable");

function NameCell({ project, showArchivedTag, error }: { project: ProjectRowData; showArchivedTag: boolean; error: string | null }) {
  return (
    <TableCell className="px-3 py-1.5 whitespace-normal @[760px]:px-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <span aria-hidden data-testid="project-color" data-color={project.color} className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
          <span className="min-w-0 break-words">
            {project.name}
          </span>
          {showArchivedTag && project.archived && <Badge>Archived</Badge>}
        </span>
        <span className="truncate pl-[18px] text-xs text-muted-foreground @[760px]:hidden">
          {clientLabel(project)} · <span className={cn(!project.billableByDefault && "font-medium text-foreground")}>{billingLabel(project)}</span>
        </span>
        <FieldError message={error} />
      </div>
    </TableCell>
  );
}

function ProjectRow({ project, canManage, showArchivedTag, handlers }: { project: ProjectRowData; canManage: boolean; showArchivedTag: boolean; handlers: RowHandlers }) {
  const { error, pending, run } = useRowAction();
  const fmt = useFormat();

  return (
    <TableRow data-testid="project-row" data-item-id={project.id} aria-busy={pending || undefined}>
      <NameCell project={project} showArchivedTag={showArchivedTag} error={error} />
      <TableCell className="hidden truncate px-4 py-1.5 text-muted-foreground @[760px]:table-cell">{clientLabel(project)}</TableCell>
      <TableCell className={cn("hidden px-4 py-1.5 @[760px]:table-cell", project.billableByDefault ? "text-muted-foreground" : "font-medium")}>{billingLabel(project)}</TableCell>
      <TableCell data-testid="project-tracked" className={cn("px-2 py-1.5 text-right tabular-nums @[760px]:px-4", project.trackedSeconds === 0 && "text-muted-foreground")}>
        {project.trackedSeconds === 0 ? "No time" : fmt.duration(project.trackedSeconds)}
      </TableCell>
      {canManage && (
        <TableCell className="px-1 py-1.5 @[760px]:px-4">
          <RowActions
            name={project.name}
            archived={project.archived}
            editLabel="Edit"
            onEdit={() => handlers.onEdit(project)}
            editInMenu
            onArchive={() => run({ tried: `archive ${project.name}`, done: `${project.name} was archived` }, () => handlers.archive(project), () => handlers.onArchived(project))}
            onRestore={() => run({ tried: `restore ${project.name}`, done: `${project.name} was restored` }, () => handlers.restore(project), () => handlers.onRestored(project))}
          />
        </TableCell>
      )}
    </TableRow>
  );
}
