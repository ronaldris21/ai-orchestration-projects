"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useRef } from "react";
import { archiveProjectAction, restoreProjectAction } from "@/app/(app)/projects/actions";
import { RowActions } from "@/components/catalog/row-actions";
import { useRowAction } from "@/components/catalog/use-catalog-row";
import { Badge } from "@/components/ui/badge";
import { FieldError } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useFormat } from "@/lib/format/provider";
import { firstDirection, type ProjectOrder, type ProjectSort } from "@/components/projects/list-sort";
import { cn } from "@/lib/utils";
import type { EditableProject } from "./project-dialog";

export type ProjectRowData = EditableProject & { clientName: string | null; archived: boolean; trackedSeconds: number };

export type RowEvents = {
  onEdit: (project: ProjectRowData, opener: HTMLElement | null) => void;
  onArchived: (project: ProjectRowData) => void;
  onRestored: (project: ProjectRowData) => void;
};

type TableProps = RowEvents & {
  projects: ProjectRowData[];
  canManage: boolean;
  showArchivedTag: boolean;
  order: ProjectOrder;
  onSort: (order: ProjectOrder) => void;
};

/** Columns drop on the card's own width: below 40rem the client and billable move under the name. */
const WIDE = "hidden @[640px]:table-cell";

export function ProjectTable({ projects, canManage, showArchivedTag, order, onSort, ...events }: TableProps) {
  const largest = projects.reduce((n, p) => Math.max(n, p.trackedSeconds), 0);
  const head = { order, onSort };
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <SortHead {...head} sort="name" className="px-3 @[640px]:px-4">
            Name
          </SortHead>
          <SortHead {...head} sort="client" className={cn(WIDE, "w-[22%] px-4")}>
            Client
          </SortHead>
          <SortHead {...head} sort="tracked" className="w-28 px-2 text-right @[640px]:w-60 @[640px]:px-4">
            Tracked
          </SortHead>
          <TableHead className={cn(WIDE, "w-30 px-4")}>Billable</TableHead>
          {canManage && (
            <TableHead className="w-12 px-1 @[640px]:w-24 @[640px]:px-4">
              <span className="sr-only">Actions</span>
            </TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {projects.map((p) => (
          <ProjectRow key={p.id} project={p} largest={largest} canManage={canManage} showArchivedTag={showArchivedTag} {...events} />
        ))}
      </TableBody>
    </Table>
  );
}

type SortHeadProps = { sort: ProjectSort; order: ProjectOrder; onSort: (order: ProjectOrder) => void; className?: string; children: React.ReactNode };

function SortHead({ sort, order, onSort, className, children }: SortHeadProps) {
  const active = order.sort === sort;
  const flipped = order.dir === "asc" ? "desc" : "asc";
  const Arrow = order.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <TableHead aria-sort={active ? (order.dir === "asc" ? "ascending" : "descending") : undefined} className={className}>
      <button
        type="button"
        onClick={() => onSort({ sort, dir: active ? flipped : firstDirection(sort) })}
        className={cn(
          "-mx-1 inline-flex h-8 items-center gap-1 rounded-sm px-1 font-medium outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          active && "text-foreground",
        )}
      >
        {children}
        <Arrow aria-hidden className={cn("size-3.5", !active && "invisible")} />
      </button>
    </TableHead>
  );
}

function ProjectRow({ project, largest, canManage, showArchivedTag, onEdit, onArchived, onRestored }: RowEvents & { project: ProjectRowData; largest: number; canManage: boolean; showArchivedTag: boolean }) {
  const { error, pending, run } = useRowAction();
  const more = useRef<HTMLButtonElement>(null);
  const client = project.clientName ?? "No client";
  const billable = project.billableByDefault ? "Billable" : "Non-billable";

  return (
    <TableRow data-testid="project-row" data-item-id={project.id} aria-busy={pending || undefined}>
      <TableCell className="px-3 py-1.5 whitespace-normal @[640px]:px-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <span aria-hidden data-testid="project-color" data-color={project.color} className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
            <span className="line-clamp-2 min-w-0 break-words" title={project.name}>
              {project.name}
            </span>
            {showArchivedTag && project.archived && <Badge>Archived</Badge>}
          </span>
          <span className="truncate pl-[18px] text-xs text-muted-foreground @[640px]:hidden">
            {client}, {billable.toLowerCase()}
          </span>
          <FieldError message={error} />
        </div>
      </TableCell>
      <TableCell className={cn(WIDE, "truncate px-4 py-1.5 text-muted-foreground")} title={client}>
        {client}
      </TableCell>
      <TableCell className="px-2 py-1.5 text-right @[640px]:px-4">
        <Tracked seconds={project.trackedSeconds} largest={largest} color={project.color} />
      </TableCell>
      <TableCell className={cn(WIDE, "px-4 py-1.5", !project.billableByDefault && "text-muted-foreground")}>{billable}</TableCell>
      {canManage && (
        <TableCell className="px-1 py-1.5 @[640px]:px-4">
          <RowActions
            name={project.name}
            archived={project.archived}
            editLabel="Edit"
            editInMenu
            moreRef={more}
            pencilClassName="hidden @[640px]:inline-flex"
            onEdit={() => onEdit(project, more.current)}
            onArchive={() => run(() => archiveProjectAction(project.id), () => onArchived(project))}
            onRestore={() => run(() => restoreProjectAction(project.id), () => onRestored(project))}
          />
        </TableCell>
      )}
    </TableRow>
  );
}

/** The time on a project, with its share of the largest one listed, so the column can be compared at a glance. */
function Tracked({ seconds, largest, color }: { seconds: number; largest: number; color: string }) {
  const fmt = useFormat();
  if (seconds <= 0) return <span className="text-xs text-muted-foreground">No time yet</span>;
  return (
    <span className="flex flex-col-reverse items-end gap-1 @[640px]:flex-row @[640px]:items-center @[640px]:justify-end @[640px]:gap-3">
      <span aria-hidden className="flex h-1.5 w-16 shrink-0 justify-end overflow-hidden rounded-full bg-muted @[640px]:w-24 @[640px]:justify-start">
        <span className="h-full min-w-0.5 rounded-full" style={{ width: `${(seconds / largest) * 100}%`, backgroundColor: color }} />
      </span>
      <span className="min-w-20 tabular-nums">{fmt.duration(seconds)}</span>
    </span>
  );
}
