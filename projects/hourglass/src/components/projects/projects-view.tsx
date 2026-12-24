"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { CatalogCard } from "@/components/catalog/catalog-card";
import { CatalogEmpty } from "@/components/catalog/catalog-empty";
import { CatalogToolbar } from "@/components/catalog/catalog-toolbar";
import { useListFilters, type ListFilters } from "@/components/catalog/use-list-filters";
import { BAR_FRAME, PageBar, PageContainer } from "@/components/layout/page";
import { EntryToasts, useEntryToasts } from "@/components/tracker/entry-toasts";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { NativeSelect } from "@/components/ui/input";
import { NO_CLIENT, type ProjectSort } from "@/lib/projects/list";
import type { ArchiveStatus } from "@/server/catalog-common";
import { ProjectDialog, type ClientOption, type EditableProject } from "./project-dialog";
import { ProjectTable, type ProjectRowData } from "./project-table";
import { useArchiving } from "./use-archiving";

type Props = {
  projects: ProjectRowData[];
  clients: ClientOption[];
  status: ArchiveStatus;
  search: string;
  /** A client's id, "none", or "" for any. */
  client: string;
  sort: ProjectSort;
  canManage: boolean;
};

function matchText(count: number, filtered: boolean) {
  const noun = count === 1 ? "project" : "projects";
  if (!filtered) return `${count} ${noun}`;
  return `${count} ${noun} ${count === 1 ? "matches" : "match"}`;
}

function ClientFilter({ client, clients, filters }: { client: string; clients: ClientOption[]; filters: ListFilters }) {
  return (
    <NativeSelect aria-label="Filter projects by client" value={client} onChange={(e) => filters.setParams({ client: e.target.value || null })} className="w-[calc(50%-0.375rem)] @[480px]:w-44">
      <option value="">All clients</option>
      <option value={NO_CLIENT}>No client</option>
      {clients.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </NativeSelect>
  );
}

type EmptyProps = Pick<Props, "status" | "search" | "client" | "canManage"> & { filters: ListFilters; onCreate: () => void };

function NoProjects({ status, search, client, canManage, filters, onCreate }: EmptyProps) {
  if (client && !search.trim()) {
    return (
      <EmptyState
        bordered
        data-testid="projects-empty"
        title="No projects match this client"
        description="Pick another client, or show them all."
        action={
          <Button variant="outline" onClick={() => filters.setParams({ client: null })}>
            Show all clients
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

/** Projects page: filters and sort in the URL, create/edit dialog, archive with Undo. Members get a read-only list. */
export function ProjectsView({ projects, clients, status, search, client, sort, canManage }: Props) {
  const filters = useListFilters(search);
  const [dialog, setDialog] = useState<{ open: boolean; project?: EditableProject }>({ open: false });
  const openCreate = () => setDialog({ open: true });
  const { toasts, push, dismiss } = useEntryToasts();
  const archiving = useArchiving(projects, push);
  const filtered = status !== "active" || search.trim() !== "" || client !== "";

  return (
    <PageContainer className={BAR_FRAME}>
      <PageBar title="Projects">
        <p role="status" data-testid="project-count" className="text-sm whitespace-nowrap text-muted-foreground tabular-nums">
          {matchText(projects.length, filtered)}
        </p>
        {canManage && (
          <Button className="ml-auto" onClick={openCreate}>
            <Plus />
            <span>
              Create<span className="max-sm:sr-only"> project</span>
            </span>
          </Button>
        )}
      </PageBar>
      <CatalogToolbar noun="projects" status={status} filters={filters} extra={<ClientFilter client={client} clients={clients} filters={filters} />} />
      {!canManage && <p className="text-sm text-muted-foreground">Only workspace owners and admins can create or change projects. Tracked shows your own time.</p>}

      {projects.length === 0 ? (
        <NoProjects status={status} search={search} client={client} canManage={canManage} filters={filters} onCreate={openCreate} />
      ) : (
        <CatalogCard data-ux="data">
          <ProjectTable
            projects={projects}
            sort={sort}
            onSort={(next) => filters.setParams({ sort: next.key, dir: next.dir })}
            canManage={canManage}
            showArchivedTag={status === "all"}
            onEdit={(project) => setDialog({ open: true, project })}
            onArchived={archiving.archived}
            onRestored={archiving.restored}
          />
        </CatalogCard>
      )}

      {canManage && (
        <ProjectDialog
          open={dialog.open}
          onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
          clients={clients}
          project={dialog.project}
          onSaved={(name, created) => push({ kind: "info", text: created ? `Created ${name}.` : `Saved ${name}.` })}
        />
      )}
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </PageContainer>
  );
}
