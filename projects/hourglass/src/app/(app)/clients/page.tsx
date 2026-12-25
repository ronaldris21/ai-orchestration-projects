import type { Metadata } from "next";
import { ClientsView } from "@/components/clients/clients-view";
import { canManageCatalog, type ArchiveStatus } from "@/server/catalog-common";
import { activeProjectCounts, archivedWithClients, listClients } from "@/server/clients";
import { getContext } from "@/server/context";

export const metadata: Metadata = { title: "Clients" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function parseStatus(value: unknown): ArchiveStatus {
  return value === "archived" || value === "all" ? value : "active";
}

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getContext();
  const params = await searchParams;
  const status = parseStatus(params.status);
  const search = typeof params.q === "string" ? params.q : "";
  const [rows, counts, archivedWith] = await Promise.all([listClients(ctx, { status, search }), activeProjectCounts(ctx), archivedWithClients(ctx)]);
  return (
    <ClientsView
      clients={rows.map((c) => ({ id: c.id, name: c.name, archived: c.archivedAt !== null, activeProjects: counts[c.id] ?? 0, archivedWith: archivedWith[c.id] }))}
      status={status}
      search={search}
      canManage={canManageCatalog(ctx.role)}
    />
  );
}
