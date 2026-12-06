"use client";

import { MoreVertical, Pencil, Plus, Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { archiveProjectAction, restoreProjectAction, type ActionResult } from "@/app/(app)/projects/actions";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ArchiveStatus } from "@/server/catalog-common";
import { ProjectDialog, type ClientOption, type EditableProject } from "./project-dialog";

export type ProjectRowData = EditableProject & { clientName: string | null; archived: boolean };

type Props = { projects: ProjectRowData[]; clients: ClientOption[]; status: ArchiveStatus; search: string; canManage: boolean };

const STATUS_LABELS: Record<ArchiveStatus, string> = { active: "Active", archived: "Archived", all: "All" };

/** Projects page: status filter, live search, create/edit dialog, archive/restore. Members get a read-only list. */
export function ProjectsView({ projects, clients, status, search, canManage }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [query, setQuery] = useState(search);
  const [dialog, setDialog] = useState<{ open: boolean; project?: EditableProject }>({ open: false });

  // Each update changes only the key it names and reads the rest from the live URL, so a debounced search firing
  // after a status change can't put the old status back.
  function navigate(next: { status?: ArchiveStatus; q?: string }) {
    const sp = new URLSearchParams(window.location.search);
    if (next.status !== undefined) {
      if (next.status === "active") sp.delete("status");
      else sp.set("status", next.status);
    }
    if (next.q !== undefined) {
      if (next.q.trim()) sp.set("q", next.q.trim());
      else sp.delete("q");
    }
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  // Filters as you type: the URL (and so the server-rendered list) follows 250 ms after the last keystroke.
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(searchTimer.current), []);
  function onSearchChange(value: string) {
    setQuery(value);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => navigate({ q: value }), 250);
  }

  const openCreate = () => setDialog({ open: true });

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
        {canManage && (
          <Button size="lg" onClick={openCreate}>
            <Plus /> Create project
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-2 rounded-lg border bg-background p-3 sm:flex-row sm:items-center">
        <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Filter</span>
        <select
          aria-label="Filter projects by status"
          value={status}
          onChange={(e) => {
            clearTimeout(searchTimer.current);
            navigate({ status: e.target.value as ArchiveStatus, q: query });
          }}
          className="h-9 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {(Object.keys(STATUS_LABELS) as ArchiveStatus[]).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search projects"
            placeholder="Find by name"
            value={query}
            onChange={(e) => onSearchChange(e.target.value)}
            className="h-9 pl-8"
          />
        </div>
      </div>

      {!canManage && <p className="text-sm text-muted-foreground">Only workspace owners and admins can create or change projects.</p>}

      <div className="overflow-hidden rounded-lg border bg-background">
        <div className="border-b bg-muted/60 px-4 py-2 text-xs font-medium text-muted-foreground">Projects</div>
        {projects.length === 0 ? (
          <EmptyState status={status} search={search} canManage={canManage} onCreate={openCreate} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="px-4 text-xs tracking-wide uppercase">Name</TableHead>
                <TableHead className="px-4 text-xs tracking-wide uppercase">Client</TableHead>
                <TableHead className="px-4 text-xs tracking-wide uppercase">Billable</TableHead>
                {canManage && (
                  <TableHead className="w-28 px-4">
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
                  onEdit={() => setDialog({ open: true, project: p })}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      {canManage && (
        <ProjectDialog
          open={dialog.open}
          onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
          clients={clients}
          project={dialog.project}
        />
      )}
    </div>
  );
}

function ProjectRow({ project, canManage, showArchivedTag, onEdit }: { project: ProjectRowData; canManage: boolean; showArchivedTag: boolean; onEdit: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<ActionResult>) {
    startTransition(async () => {
      const r = await action();
      setError(r.ok ? null : r.message);
    });
  }

  return (
    <TableRow data-testid="project-row" aria-busy={pending || undefined}>
      <TableCell className="px-4 py-2.5 align-middle">
        <span className="flex items-center gap-2 font-medium">
          <span aria-hidden data-testid="project-color" data-color={project.color} className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
          {project.name}
          {showArchivedTag && project.archived && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">Archived</span>
          )}
        </span>
        {error && (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {error}
          </p>
        )}
      </TableCell>
      <TableCell className="px-4 py-2.5 align-middle text-muted-foreground">{project.clientName ?? "—"}</TableCell>
      <TableCell className="px-4 py-2.5 align-middle text-muted-foreground">{project.billableByDefault ? "Billable" : "Non-billable"}</TableCell>
      {canManage && (
        <TableCell className="px-4 py-2.5 text-right align-middle">
          <div className="flex justify-end gap-1">
            {!project.archived && (
              <Button variant="ghost" size="icon" aria-label={`Edit ${project.name}`} onClick={onEdit}>
                <Pencil />
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`More actions for ${project.name}`} />}>
                <MoreVertical />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {project.archived ? (
                  <DropdownMenuItem onClick={() => run(() => restoreProjectAction(project.id))}>Restore</DropdownMenuItem>
                ) : (
                  <>
                    <DropdownMenuItem onClick={onEdit}>Edit</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => run(() => archiveProjectAction(project.id))}>Archive</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </TableCell>
      )}
    </TableRow>
  );
}

function EmptyState({ status, search, canManage, onCreate }: { status: ArchiveStatus; search: string; canManage: boolean; onCreate: () => void }) {
  if (search.trim()) {
    return <Empty title={`No projects match "${search.trim()}"`} hint="Try a different name, or check the archived list." />;
  }
  if (status === "archived") {
    return <Empty title="No archived projects" hint="Projects you archive show up here, and you can restore them at any time." />;
  }
  return (
    <Empty
      title="No projects yet"
      hint={canManage ? "Projects group your time entries, optionally under a client." : "An owner or admin of this workspace can create projects."}
    >
      {canManage && (
        <Button className="mt-3" onClick={onCreate}>
          <Plus /> Create your first project
        </Button>
      )}
    </Empty>
  );
}

function Empty({ title, hint, children }: { title: string; hint: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 px-6 py-14 text-center" data-testid="projects-empty">
      <p className="font-medium">{title}</p>
      <p className="max-w-md text-sm text-muted-foreground">{hint}</p>
      {children}
    </div>
  );
}
