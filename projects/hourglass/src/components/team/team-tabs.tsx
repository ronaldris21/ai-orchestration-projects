import Link from "next/link";
import type { TeamTab } from "@/lib/team-list";
import { cn } from "@/lib/utils";

const TABS: { tab: TeamTab; label: string; href: string }[] = [
  { tab: "members", label: "Members", href: "/team" },
  { tab: "invites", label: "Pending invites", href: "/team?tab=invites" },
];

/** Members and pending invites, each at its own address. Drawn as the report tabs are. */
export function TeamTabs({ current, counts }: { current: TeamTab; counts: Record<TeamTab, number> }) {
  return (
    <nav aria-label="Team lists" className="flex h-9 shrink-0 items-center rounded-md border border-input bg-card p-1">
      {TABS.map(({ tab, label, href }) => {
        const active = tab === current;
        return (
          <Link
            key={tab}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-sm px-2 text-sm sm:px-3 font-medium whitespace-nowrap outline-none transition-colors duration-(--duration-fast) focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            )}
          >
            {label} <span className="tabular-nums">{counts[tab]}</span>
          </Link>
        );
      })}
    </nav>
  );
}
