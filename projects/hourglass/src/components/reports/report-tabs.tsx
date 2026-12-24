"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { label: "Summary", href: "/reports/summary" },
  { label: "Detailed", href: "/reports/detailed" },
  { label: "Weekly", href: "/reports/weekly" },
];

/** The report types. A tab keeps the range and filters of the report on screen, from its first page. */
export function ReportTabs() {
  const pathname = usePathname();
  const state = new URLSearchParams(useSearchParams());
  state.delete("page");
  const query = state.size ? `?${state}` : "";
  return (
    <nav aria-label="Report type" className="flex gap-1 border-b">
      {TABS.map((tab) => {
        const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={`${tab.href}${query}`}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px h-10 border-b-2 border-transparent px-3 text-sm leading-10 font-medium text-muted-foreground outline-none transition-colors duration-(--duration-fast) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              active && "border-primary text-foreground",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
