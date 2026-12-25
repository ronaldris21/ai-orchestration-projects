import type { Metadata } from "next";
import { ClientsView } from "@/components/clients/clients-view";
import { parsePage } from "@/lib/reports/summary-url";
import { canManageCatalog, type ArchiveStatus } from "@/server/catalog-common";
import { pageClients } from "@/server/clients";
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
  const { rows, ...list } = await pageClients(ctx, { status, search, page: parsePage(params.page) });
  return (
    <ClientsView
      clients={rows.map((c) => ({ id: c.id, name: c.name, archived: c.archivedAt !== null, activeProjects: c.activeProjects }))}
      list={list}
      status={status}
      search={search}
      canManage={canManageCatalog(ctx.role)}
    />
  );
}
