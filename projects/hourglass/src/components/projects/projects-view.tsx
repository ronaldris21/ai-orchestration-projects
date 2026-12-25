"use client";

import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AddedNotice, useAddedElsewhere } from "@/components/catalog/added-notice";
import { CatalogEmpty } from "@/components/catalog/catalog-empty";
import { CatalogPager, type PageInfo } from "@/components/catalog/catalog-pager";
import { useListFilters, type ListFilters } from "@/components/catalog/use-list-filters";
import { ToolbarPage } from "@/components/layout/page";
import { EntryToasts } from "@/components/tracker/entry-toasts";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { orderParams, type ProjectOrder } from "@/lib/projects-list";
import { ProjectDialog, type EditableProject } from "./project-dialog";
import { ProjectsTable, type ProjectRowData } from "./projects-table";
import { ProjectsToolbar, type ProjectFilter } from "./projects-toolbar";
import { useProjectChanges } from "./use-project-changes";

type Client = { id: string; name: string; archived: boolean };
type Props = { projects: ProjectRowData[]; list: PageInfo; clients: Client[]; filter: ProjectFilter; order: ProjectOrder; canManage: boolean; nothingYet: boolean };

type EmptyProps = { filter: ProjectFilter; filters: ListFilters; canManage: boolean; onCreate: () => void };

function ProjectsEmpty({ filter, filters, canManage, onCreate }: EmptyProps) {
  if (filter.client) {
    return (
      <EmptyState
        bordered
        data-testid="projects-empty"
        title="No projects match these filters"
        description="Try another client, or clear the filters."
        action={
          <Button variant="outline" onClick={() => filters.clearAll(["client"])}>
            Clear filters
          </Button>
        }
      />
    );
  }
  return (
    <CatalogEmpty
      noun="projects"
      status={filter.status}
      search={filter.search}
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

/** The pencil is still in its row; a menu item went with its menu, so that edit returns to "More actions". */
function openerIn({ id, control }: { id: string; control: Element | null }): HTMLElement | null | undefined {
  const row = document.querySelector(`[data-item-id="${id}"]`);
  return row?.contains(control) ? (control as HTMLElement) : row?.querySelector<HTMLElement>('button[aria-label^="More actions"]');
}

/** The dialog's state, and where focus goes when it closes: the control that opened it, else the toolbar's Create. */
function useProjectDialog() {
  const [state, setState] = useState<{ open: boolean; project?: EditableProject }>({ open: false });
  const createRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<{ id: string; control: Element | null } | null>(null);
  return {
    ...state,
    createRef,
    create() {
      opener.current = null;
      setState({ open: true });
    },
    edit(project: EditableProject) {
      opener.current = { id: project.id, control: document.activeElement };
      setState({ open: true, project });
    },
    close: () => setState((s) => ({ ...s, open: false })),
    returnFocus: () => (opener.current && openerIn(opener.current)) || createRef.current,
  };
}

/** The first project replaces the empty state and its button, so focus goes to the Create that takes its place. */
function useFocusOnFirst(nothingYet: boolean, createRef: React.RefObject<HTMLButtonElement | null>) {
  const wasEmpty = useRef(nothingYet);
  useEffect(() => {
    if (wasEmpty.current && !nothingYet) createRef.current?.focus();
    wasEmpty.current = nothingYet;
  }, [nothingYet, createRef]);
}

/** Projects: the list first, filtered and sorted from the URL. Members get it read-only, with their own time. */
export function ProjectsView({ projects, list, clients, filter, order, canManage, nothingYet }: Props) {
  const filters = useListFilters(filter.search, list.page);
  const added = useAddedElsewhere(projects);
  const dialog = useProjectDialog();
  const searchRef = useRef<HTMLInputElement>(null);
  const changes = useProjectChanges(projects, searchRef, filter);
  useFocusOnFirst(nothingYet, dialog.createRef);

  return (
    <ToolbarPage>
      <ProjectsToolbar
        filter={filter}
        order={order}
        clients={clients}
        count={list.count}
        filters={filters}
        canManage={canManage}
        onCreate={dialog.create}
        searchRef={searchRef}
        createRef={dialog.createRef}
        bare={nothingYet}
      />

      <AddedNotice name={added.elsewhere} show={filters.show} />

      {projects.length === 0 ? (
        <ProjectsEmpty filter={filter} filters={filters} canManage={canManage} onCreate={dialog.create} />
      ) : (
        <ProjectsTable
          projects={projects}
          order={order}
          onSort={(next) => filters.setParams(orderParams(next))}
          canManage={canManage}
          showArchivedTag={filter.status === "all"}
          handlers={{ onEdit: dialog.edit, archive: changes.archive, onArchived: changes.archived, restore: changes.restore, onRestored: changes.restored }}
        />
      )}

      <CatalogPager list={list} />

      {canManage && (
        <ProjectDialog
          open={dialog.open}
          onClose={dialog.close}
          returnFocus={dialog.returnFocus}
          onSaved={(message, created) => {
            changes.say(message);
            if (created) added.note(created);
          }}
          clients={clients.filter((c) => !c.archived)}
          project={dialog.project}
        />
      )}
      <EntryToasts toasts={changes.toasts} onDismiss={changes.dismiss} />
    </ToolbarPage>
  );
}
