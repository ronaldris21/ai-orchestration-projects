import { BarChart3, CalendarDays, Clock, FolderKanban, Settings, Tag, Users, UserSquare2, type LucideIcon } from "lucide-react";

export type NavItem = { label: string; href: string; icon: LucideIcon };
export type NavSection = { title?: string; items: NavItem[] };

export const NAV_SECTIONS: NavSection[] = [
  {
    items: [
      { label: "Time tracker", href: "/tracker", icon: Clock },
      { label: "Calendar", href: "/calendar", icon: CalendarDays },
    ],
  },
  {
    title: "Analyze",
    items: [{ label: "Reports", href: "/reports", icon: BarChart3 }],
  },
  {
    title: "Manage",
    items: [
      { label: "Projects", href: "/projects", icon: FolderKanban },
      { label: "Clients", href: "/clients", icon: UserSquare2 },
      { label: "Tags", href: "/tags", icon: Tag },
      { label: "Team", href: "/team", icon: Users },
      { label: "Settings", href: "/settings", icon: Settings },
    ],
  },
];

export const NAV_ITEMS: NavItem[] = NAV_SECTIONS.flatMap((s) => s.items);

/** The nav item for a pathname: exact match or a nested route under it. */
export function activeNavItem(pathname: string): NavItem | undefined {
  return NAV_ITEMS.find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
}
