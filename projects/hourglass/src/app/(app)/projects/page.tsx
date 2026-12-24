import type { Metadata } from "next";
import { ProjectsView } from "@/components/projects/projects-view";
import { parseSort } from "@/components/projects/projects-list";
import { canManageCatalog, type ArchiveStatus } from "@/server/catalog-common";
import { listClients } from "@/server/clients";
import { getContext } from "@/server/context";
import { listProjects, trackedSecondsByProject } from "@/server/projects";

export const metadata: Metadata = { title: "Projects" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function parseStatus(value: unknown): ArchiveStatus {
  return value === "archived" || value === "all" ? value : "active";
}

/** `?client=` as a filter: a client of this workspace, "none" for projects without one, otherwise no filter. */
function parseClient(value: unknown, ids: readonly string[]): string {
  if (value === "none") return "none";
  return ids.find((id) => id === value) ?? "";
}

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getContext();
  const params = await searchParams;
  const status = parseStatus(params.status);
  const search = typeof params.q === "string" ? params.q : "";
  // Every role may list clients. Archived ones stay in the filter: their archived projects still carry them.
  const clients = await listClients(ctx, { status: "all" });
  const client = parseClient(params.client, clients.map((c) => c.id));
  const [rows, tracked] = await Promise.all([
    listProjects(ctx, { status, search, clientId: client === "none" ? null : client || undefined }),
    trackedSecondsByProject(ctx),
  ]);
  return (
    <ProjectsView
      projects={rows.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        clientId: p.clientId,
        clientName: p.clientName,
        billableByDefault: p.billableByDefault,
        archived: p.archivedAt !== null,
        trackedSeconds: tracked.get(p.id) ?? 0,
      }))}
      clients={clients.map((c) => ({ id: c.id, name: c.name, archived: c.archivedAt !== null }))}
      query={{ status, search, client, sort: parseSort(params.sort, params.dir) }}
      canManage={canManageCatalog(ctx.role)}
    />
  );
}
