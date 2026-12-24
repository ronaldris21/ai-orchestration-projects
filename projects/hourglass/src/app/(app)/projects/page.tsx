import type { Metadata } from "next";
import { ProjectsView } from "@/components/projects/projects-view";
import { parseOrder, sortProjects } from "@/lib/projects-list";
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

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getContext();
  const params = await searchParams;
  const status = parseStatus(params.status);
  const search = text(params.q);
  // `none` is the projects without a client; anything that is not one of the workspace's clients matches nothing.
  const client = text(params.client);
  const order = parseOrder(params.sort, params.dir);
  const [rows, clients, tracked] = await Promise.all([
    listProjects(ctx, { status, search, clientId: client === "none" ? null : client || undefined }),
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
  // No project at all, archived ones included: there is nothing to search or filter.
  const unfiltered = status === "active" && !search && !client;
  const nothingYet = unfiltered && !rows.length && !(await listProjects(ctx, { status: "all" })).length;
  return (
    <ProjectsView
      nothingYet={nothingYet}
      projects={sortProjects(projects, order)}
      clients={clients.map((c) => ({ id: c.id, name: c.name, archived: c.archivedAt !== null }))}
      filter={{ status, search, client }}
      order={order}
      canManage={canManageCatalog(ctx.role)}
    />
  );
}
