"use client";

import { Bell, CircleHelp, Menu } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { Logo } from "./logo";
import { SidebarNav } from "./sidebar-nav";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu, WorkspaceSwitcher } from "./top-bar-menus";

type Ws = { id: string; name: string };
type Props = { children: React.ReactNode; user: { name: string; email: string }; workspace: Ws; workspaces: Ws[] };

/** Clockify-style layout: full-width top bar, collapsible left sidebar on desktop, slide-out drawer on mobile. */
export function AppShell({ children, user, workspace, workspaces }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex h-dvh flex-col bg-background">
      <header data-testid="topbar" className="flex h-14 shrink-0 items-center gap-2 border-b bg-background px-2 sm:px-3">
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
          className="hidden md:inline-flex"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((c) => !c)}
        >
          <Menu />
        </Button>
        <Link href="/tracker" className="flex items-center" aria-label="Hourglass home">
          <Logo />
        </Link>
        <div className="ml-4 hidden items-center gap-2 border-l pl-4 text-sm text-muted-foreground sm:flex">
          <WorkspaceSwitcher workspace={workspace} workspaces={workspaces} />
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label="Help">
            <CircleHelp />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Notifications">
            <Bell />
          </Button>
          <ThemeToggle />
          <UserMenu user={user} />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside
          data-testid="sidebar"
          className={cn(
            "hidden shrink-0 overflow-y-auto border-r bg-sidebar transition-[width] duration-200 md:block",
            collapsed ? "w-16" : "w-56",
          )}
        >
          <SidebarNav collapsed={collapsed} />
        </aside>

        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent side="left" className="w-64 gap-0 bg-sidebar p-0">
            <div className="flex h-14 items-center border-b px-4">
              <SheetTitle>
                <Logo />
              </SheetTitle>
            </div>
            <SidebarNav onNavigate={() => setMobileOpen(false)} />
          </SheetContent>
        </Sheet>

        <main className="min-w-0 flex-1 overflow-y-auto bg-muted/40">{children}</main>
      </div>
    </div>
  );
}
