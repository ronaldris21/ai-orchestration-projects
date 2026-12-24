import type { Metadata } from "next";
import { ProjectsView } from "@/components/projects/projects-view";
import { parseProjectOrder, sortProjects } from "@/components/projects/list-sort";
import { canManageCatalog, type ArchiveStatus } from "@/server/catalog-common";
import { listClients } from "@/server/clients";
import { getContext } from "@/server/context";
import { listProjects, trackedSecondsByProject } from "@/server/projects";

export const metadata: Metadata = { title: "Projects" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function parseStatus(value: unknown): ArchiveStatus {
  return value === "archived" || value === "all" ? value : "active";
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
/** The list's client filter as the query wants it: none set, "no client", or one client. */
const clientFilter = (value: string) => (value === "none" ? null : value || undefined);

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getContext();
  const params = await searchParams;
  const status = parseStatus(params.status);
  const search = text(params.q);
  const client = text(params.client);
  const order = parseProjectOrder(params);
  const [rows, clients, tracked] = await Promise.all([
    listProjects(ctx, { status, search, clientId: clientFilter(client) }),
    listClients(ctx, { status: "all" }),
    trackedSecondsByProject(ctx),
  ]);
  const projects = rows.map((p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    clientId: p.clientId,
    clientName: p.clientName,
    billableByDefault: p.billableByDefault,
    archived: p.archivedAt !== null,
    trackedSeconds: tracked.get(p.id) ?? 0,
  }));
  return (
    <ProjectsView
      projects={sortProjects(projects, order)}
      clients={clients.filter((c) => c.archivedAt === null).map((c) => ({ id: c.id, name: c.name }))}
      filterClients={clients.map((c) => ({ id: c.id, name: c.archivedAt === null ? c.name : `${c.name} (archived)` }))}
      client={client}
      order={order}
      status={status}
      search={search}
      canManage={canManageCatalog(ctx.role)}
    />
  );
}
