"use client";

import { Menu } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { NavSection } from "./nav";
import { SidebarNav } from "./sidebar-nav";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu, WorkspaceSwitcher } from "./top-bar-menus";

type Ws = { id: string; name: string };
type Props = {
  children: React.ReactNode;
  logo: React.ReactNode;
  homeHref: string;
  homeLabel: string;
  nav: NavSection[];
  user: { name: string; email: string; initials: string };
  workspace: Ws;
  workspaces: Ws[];
  /** Live state for the top bar, on its own row on a narrow screen, else never squeezed: the workspace name gives way to it. Takes no room while it renders nothing. */
  status?: React.ReactNode;
};

/** Full-width top bar, collapsible left sidebar on desktop, slide-out drawer on mobile. Knows nothing about the product: brand and navigation come in as props. */
export function AppShell({ children, logo, homeHref, homeLabel, nav, user, workspace, workspaces, status }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex h-dvh flex-col bg-background">
      <header data-testid="topbar" className="flex min-h-14 shrink-0 items-center gap-x-1 border-b bg-card px-3 min-[360px]:gap-x-2 max-md:has-[>[data-slot=header-status]:not(:empty)]:flex-wrap sm:px-4">
        <Button
          variant="ghost"
          size="icon"
          className="md:hidden"
          aria-label="Open menu"
          onClick={() => setMobileOpen(true)}
        >
          <Menu />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="hidden aria-expanded:bg-transparent aria-expanded:hover:bg-accent md:inline-flex"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((c) => !c)}
        >
          <Menu />
        </Button>
        <Link
          href={homeHref}
          className="flex items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
          aria-label={homeLabel}
        >
          {logo}
        </Link>
        <div className="ml-4 hidden min-w-0 items-center gap-2 border-l pl-4 text-sm text-muted-foreground sm:flex">
          <WorkspaceSwitcher workspace={workspace} workspaces={workspaces} />
        </div>
        <div data-slot="header-status" className="order-last w-full min-w-0 empty:hidden md:order-none md:ml-4 md:w-auto md:flex-[1_0_auto]">
          {status}
        </div>
        <div className="ml-auto flex h-[calc(3.5rem-1px)] items-center gap-1">
          <ThemeToggle />
          <UserMenu user={user} />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside
          data-testid="sidebar"
          className={cn("hidden shrink-0 overflow-y-auto border-r border-sidebar-border bg-sidebar md:block", collapsed ? "w-16" : "w-56")}
        >
          <SidebarNav sections={nav} collapsed={collapsed} />
        </aside>

        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent side="left" className="w-64 gap-0 overflow-y-auto bg-sidebar p-0">
            <div className="flex h-14 shrink-0 items-center border-b px-4">
              <SheetTitle>{logo}</SheetTitle>
            </div>
            {/* Below sm the top bar has no room for the workspace: it is here instead. */}
            <div className="flex shrink-0 border-b px-3 py-2 sm:hidden [&>span]:px-2 [&>span]:wrap-anywhere [&>span]:whitespace-normal">
              <WorkspaceSwitcher workspace={workspace} workspaces={workspaces} onPick={() => setMobileOpen(false)} />
            </div>
            <SidebarNav sections={nav} onNavigate={() => setMobileOpen(false)} />
          </SheetContent>
        </Sheet>

        <main className="min-w-0 flex-1 overflow-y-auto bg-background">{children}</main>
      </div>
    </div>
  );
}
