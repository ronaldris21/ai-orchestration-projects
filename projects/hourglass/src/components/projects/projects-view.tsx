"use client";

import { Plus } from "lucide-react";
import { useRef, useState } from "react";
import { CatalogEmpty } from "@/components/catalog/catalog-empty";
import { useListFilters, type ListFilters } from "@/components/catalog/use-list-filters";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { EntryToasts, useEntryToasts } from "@/components/tracker/entry-toasts";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { sortParams, sortProjects } from "@/components/projects/projects-list";
import { ProjectDialog, type EditableProject } from "./project-dialog";
import { ProjectsTable, type ProjectRowData } from "./projects-table";
import { ProjectsToolbar, type FilterClient, type ProjectQuery } from "./projects-toolbar";
import { useProjectArchive } from "./use-project-archive";

export type { ProjectRowData };

type Props = { projects: ProjectRowData[]; clients: FilterClient[]; query: ProjectQuery; canManage: boolean };

/** Projects page: search, status and client filters, sortable list, create/edit dialog, archive with undo. */
export function ProjectsView({ projects, clients, query, canManage }: Props) {
  const filters = useListFilters(query.search);
  const [dialog, setDialog] = useState<{ open: boolean; project?: EditableProject }>({ open: false });
  const createRef = useRef<HTMLButtonElement>(null);
  const { toasts, push, dismiss } = useEntryToasts();
  const sorted = sortProjects(projects, query.sort);
  const { archive, restore } = useProjectArchive(sorted, push);
  const openCreate = () => setDialog({ open: true });

  return (
    <PageContainer className="gap-4">
      <PageHeader
        title="Projects"
        actions={
          canManage && (
            <Button ref={createRef} onClick={openCreate}>
              <Plus /> Create project
            </Button>
          )
        }
      />
      <ProjectsToolbar query={query} clients={clients} matches={projects.length} filters={filters} />
      {!canManage && <p className="-mt-2 text-xs text-muted-foreground">Only workspace owners and admins can create or change projects. Tracked shows your own time.</p>}

      {sorted.length === 0 ? (
        <ProjectsEmpty query={query} filters={filters} canManage={canManage} onCreate={openCreate} />
      ) : (
        <ProjectsTable
          projects={sorted}
          sort={query.sort}
          onSort={(sort) => filters.setParams(sortParams(sort))}
          canManage={canManage}
          showArchivedTag={query.status === "all"}
          onEdit={(project) => setDialog({ open: true, project })}
          onArchive={archive}
          onRestore={restore}
        />
      )}

      {canManage && (
        <ProjectDialog
          open={dialog.open}
          onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
          clients={clients.filter((c) => !c.archived)}
          project={dialog.project}
          onSaved={(text) => push({ kind: "info", text })}
          returnFocus={dialog.project ? undefined : createRef}
        />
      )}
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </PageContainer>
  );
}

type EmptyProps = { query: ProjectQuery; filters: ListFilters; canManage: boolean; onCreate: () => void };

function ProjectsEmpty({ query, filters, canManage, onCreate }: EmptyProps) {
  if (query.client && !query.search.trim()) {
    return (
      <EmptyState
        bordered
        data-testid="projects-empty"
        title="No projects match these filters"
        description="No project of this client has this status."
        action={
          <Button variant="ghost" onClick={() => filters.setParams({ client: "" })}>
            Clear client filter
          </Button>
        }
      />
    );
  }
  return (
    <CatalogEmpty
      noun="projects"
      status={query.status}
      search={query.search}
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
