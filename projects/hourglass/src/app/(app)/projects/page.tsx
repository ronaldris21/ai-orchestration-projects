import type { Metadata } from "next";
import { ProjectsView } from "@/components/projects/projects-view";
import { NO_CLIENT, parseProjectSort, sortProjects } from "@/lib/projects/list";
import { canManageCatalog, parseListParams } from "@/server/catalog-common";
import { listClients } from "@/server/clients";
import { getContext } from "@/server/context";
import { trackedSecondsByProject } from "@/server/project-time";
import { listProjects } from "@/server/projects";

export const metadata: Metadata = { title: "Projects" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getContext();
  const params = await searchParams;
  const { status, search } = parseListParams(params);
  const client = typeof params.client === "string" ? params.client : "";
  const sort = parseProjectSort(params.sort, params.dir);
  const [rows, clients, tracked] = await Promise.all([
    listProjects(ctx, { status, search, clientId: client === NO_CLIENT ? null : client || undefined }),
    listClients(ctx),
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
      projects={sortProjects(projects, sort)}
      clients={clients.map((c) => ({ id: c.id, name: c.name }))}
      status={status}
      search={search}
      client={client}
      sort={sort}
      canManage={canManageCatalog(ctx.role)}
    />
  );
}
