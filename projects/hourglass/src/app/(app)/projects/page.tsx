import type { Metadata } from "next";
import { NO_CLIENT, parseOrder, sortProjects } from "@/components/projects/project-list";
import { ProjectsView } from "@/components/projects/projects-view";
import { canManageCatalog, isUuid, type ArchiveStatus } from "@/server/catalog-common";
import { listClients } from "@/server/clients";
import { getContext } from "@/server/context";
import { listProjects, trackedByProject } from "@/server/projects";

export const metadata: Metadata = { title: "Projects" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function parseStatus(value: unknown): ArchiveStatus {
  return value === "archived" || value === "all" ? value : "active";
}

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getContext();
  const params = await searchParams;
  const status = parseStatus(params.status);
  const search = typeof params.q === "string" ? params.q : "";
  const client = params.client === NO_CLIENT || isUuid(params.client) ? (params.client as string) : "";
  const order = parseOrder(params.sort, params.dir);
  const canManage = canManageCatalog(ctx.role);
  const [projects, clients, tracked] = await Promise.all([
    listProjects(ctx, { status, search, clientId: client === NO_CLIENT ? null : client || undefined }),
    listClients(ctx, { status: "all" }),
    trackedByProject(ctx),
  ]);
  const rows = projects.map((p) => ({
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
      projects={sortProjects(rows, order)}
      clients={clients.map((c) => ({ id: c.id, name: c.name, archived: c.archivedAt !== null }))}
      status={status}
      search={search}
      client={client}
      order={order}
      canManage={canManage}
    />
  );
}
