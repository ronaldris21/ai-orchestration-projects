import type { Metadata } from "next";
import { getContext } from "@/server/context";
import { parsePage } from "@/lib/reports/summary-url";
import { canManageTags, pageTags, parseTagStatus } from "@/server/tags";
import { TagsView } from "./tags-view";

export const metadata: Metadata = { title: "Tags" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getContext();
  const params = await searchParams;
  const status = parseTagStatus(params.status);
  const search = typeof params.q === "string" ? params.q : "";
  const { rows, ...list } = await pageTags(ctx, { status, search, page: parsePage(params.page) });
  return (
    <TagsView
      tags={rows.map((t) => ({ id: t.id, name: t.name, archived: t.archivedAt !== null }))}
      list={list}
      status={status}
      search={search}
      canManage={canManageTags(ctx.role)}
    />
  );
}
