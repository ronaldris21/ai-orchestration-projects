import { BarChart3, CalendarDays, Clock, FolderKanban, LayoutDashboard, Settings, Table2, Tag, Users, UserSquare2 } from "lucide-react";
import type { NavSection } from "@/components/shell/nav";

export const HOME_HREF = "/tracker";

export const NAV_SECTIONS: NavSection[] = [
  {
    items: [
      { label: "Time tracker", href: "/tracker", icon: <Clock /> },
      { label: "Timesheet", href: "/timesheet", icon: <Table2 /> },
      { label: "Calendar", href: "/calendar", icon: <CalendarDays /> },
    ],
  },
  {
    title: "Analyze",
    items: [
      { label: "My week", href: "/dashboard", icon: <LayoutDashboard /> },
      { label: "Reports", href: "/reports", icon: <BarChart3 /> },
    ],
  },
  {
    title: "Manage",
    items: [
      { label: "Projects", href: "/projects", icon: <FolderKanban /> },
      { label: "Clients", href: "/clients", icon: <UserSquare2 /> },
      { label: "Tags", href: "/tags", icon: <Tag /> },
      { label: "Team", href: "/team", icon: <Users /> },
      { label: "Settings", href: "/settings", icon: <Settings /> },
    ],
  },
];
