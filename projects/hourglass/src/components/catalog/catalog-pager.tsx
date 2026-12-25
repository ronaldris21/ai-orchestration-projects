"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Pager } from "@/components/ui/pager";
import type { Page } from "@/server/paging";

export type PageInfo = Omit<Page<unknown>, "rows">;

/** The pager of a catalog list: every parameter of the URL but the page goes along to the next one. */
export function CatalogPager({ list }: { list: PageInfo }) {
  const path = usePathname();
  const params = new URLSearchParams(useSearchParams());
  params.delete("page");
  return <Pager {...list} path={path} query={params.toString()} />;
}
