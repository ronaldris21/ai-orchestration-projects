import type { Metadata } from "next";
import { ProjectsView } from "@/components/projects/projects-view";
import { canManageCatalog, type ArchiveStatus } from "@/server/catalog-common";
import { listClients } from "@/server/clients";
import { getContext } from "@/server/context";
import { listProjects } from "@/server/projects";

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
  const canManage = canManageCatalog(ctx.role);
  const [rows, clients] = await Promise.all([listProjects(ctx, { status, search }), canManage ? listClients(ctx) : Promise.resolve([])]);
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
      }))}
      clients={clients.map((c) => ({ id: c.id, name: c.name }))}
      status={status}
      search={search}
      canManage={canManage}
    />
  );
}
