"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { archiveProjectAction, restoreProjectAction } from "@/app/(app)/projects/actions";
import { RowActions } from "@/components/catalog/row-actions";
import { useRowAction } from "@/components/catalog/use-catalog-row";
import { Badge } from "@/components/ui/badge";
import { FieldError } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useFormat } from "@/lib/format/provider";
import { FIRST_DIR, type ProjectSort, type SortKey } from "@/lib/projects/list";
import { cn } from "@/lib/utils";
import type { EditableProject } from "./project-dialog";

export type ProjectRowData = EditableProject & { clientName: string | null; archived: boolean; trackedSeconds: number };

type Props = {
  projects: ProjectRowData[];
  sort: ProjectSort;
  onSort: (sort: ProjectSort) => void;
  canManage: boolean;
  showArchivedTag: boolean;
  onEdit: (project: EditableProject) => void;
  onArchived: (project: ProjectRowData) => void;
  onRestored: (project: ProjectRowData) => void;
};

const SORT_NAMES: Record<SortKey, string> = { name: "Name", client: "Client", tracked: "Tracked" };

function SortButton({ column, sort, onSort, className }: { column: SortKey; sort: ProjectSort; onSort: (sort: ProjectSort) => void; className?: string }) {
  const active = sort.key === column;
  const Arrow = sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      aria-label={`Sort by ${SORT_NAMES[column].toLowerCase()}`}
      aria-pressed={active}
      onClick={() => onSort({ key: column, dir: !active ? FIRST_DIR[column] : sort.dir === "asc" ? "desc" : "asc" })}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-sm px-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        active && "font-semibold text-foreground",
        className,
      )}
    >
      {SORT_NAMES[column]}
      {/* Room is kept for the arrow, so sorting moves no header. */}
      <Arrow aria-hidden className={cn("size-3.5", !active && "invisible")} />
    </button>
  );
}

const ariaSort = (sort: ProjectSort, column: SortKey) => (sort.key === column ? (sort.dir === "asc" ? "ascending" : "descending") : undefined);

/** The list: sortable by name, client and tracked time. Narrow cards fold the client under the name. */
export function ProjectTable({ projects, sort, onSort, ...row }: Props) {
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead aria-sort={ariaSort(sort, "name")} className="px-3">
            <SortButton column="name" sort={sort} onSort={onSort} />
            <SortButton column="client" sort={sort} onSort={onSort} className="ml-2 @[580px]:hidden" />
          </TableHead>
          <TableHead aria-sort={ariaSort(sort, "client")} className="hidden w-[26%] px-3 @[580px]:table-cell">
            <SortButton column="client" sort={sort} onSort={onSort} />
          </TableHead>
          <TableHead className="hidden w-28 px-4 @[580px]:table-cell">Billable</TableHead>
          <TableHead aria-sort={ariaSort(sort, "tracked")} className="w-24 px-2 text-right @[580px]:w-28 @[580px]:px-3">
            <SortButton column="tracked" sort={sort} onSort={onSort} />
          </TableHead>
          {row.canManage && (
            <TableHead className="w-20 px-1 @[580px]:w-24 @[580px]:px-4">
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
  );
}

type RowProps = Omit<Props, "projects" | "sort" | "onSort"> & { project: ProjectRowData };

function ProjectRow({ project, canManage, showArchivedTag, onEdit, onArchived, onRestored }: RowProps) {
  const { error, pending, run } = useRowAction();
  const fmt = useFormat();
  const client = project.clientName ?? "No client";
  const billable = project.billableByDefault ? "Billable" : "Non-billable";

  return (
    <TableRow data-testid="project-row" data-item-id={project.id} aria-busy={pending || undefined}>
      <TableCell className="px-3 py-1.5 @[580px]:px-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <span aria-hidden data-testid="project-color" data-color={project.color} className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
            {/* A phone gives the name two lines: one is too short to tell projects apart. */}
            <span className="line-clamp-2 min-w-0 break-words whitespace-normal @[580px]:line-clamp-1" title={project.name}>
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
      <TableCell data-testid="project-tracked" className={cn("px-2 py-1.5 text-right tabular-nums @[580px]:px-4", project.trackedSeconds === 0 && "text-muted-foreground")}>
        {project.trackedSeconds === 0 ? "No time" : fmt.duration(project.trackedSeconds)}
      </TableCell>
      {canManage && (
        <TableCell className="px-1 py-1.5 @[580px]:px-4">
          <RowActions
            name={project.name}
            archived={project.archived}
            editLabel="Edit"
            onEdit={() => onEdit(project)}
            editInMenu
            onArchive={() => run(() => archiveProjectAction(project.id), () => onArchived(project))}
            onRestore={() => run(() => restoreProjectAction(project.id), () => onRestored(project))}
          />
        </TableCell>
      )}
    </TableRow>
  );
}
