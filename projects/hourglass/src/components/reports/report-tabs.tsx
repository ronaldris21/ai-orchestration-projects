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
    <nav aria-label="Report type" className="flex h-9 shrink-0 items-center rounded-md border border-input bg-card p-1">
      {TABS.map((tab) => {
        const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={`${tab.href}${query}`}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-7 items-center rounded-sm px-3 text-sm font-medium outline-none transition-colors duration-(--duration-fast) focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
