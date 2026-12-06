import type { Metadata } from "next";
import { getContext } from "@/server/context";
import { canManageTags, listTags, parseTagStatus } from "@/server/tags";
import { TagsView } from "./tags-view";

export const metadata: Metadata = { title: "Tags" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getContext();
  const params = await searchParams;
  const status = parseTagStatus(params.status);
  const search = typeof params.q === "string" ? params.q : "";
  const rows = await listTags(ctx, { status, search });
  return (
    <TagsView
      tags={rows.map((t) => ({ id: t.id, name: t.name, archived: t.archivedAt !== null }))}
      status={status}
      search={search}
      canManage={canManageTags(ctx.role)}
    />
  );
}
