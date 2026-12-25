"use client";

import { Menu } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/input";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { NavSection } from "./nav";
import { SidebarNav } from "./sidebar-nav";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu, useWatchedSwitch, WorkspaceSwitcher } from "./top-bar-menus";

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

type NavSheetProps = Pick<Props, "logo" | "nav" | "workspace" | "workspaces"> & { open: boolean; onOpenChange: (open: boolean) => void };

const TYPED_IN = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** A field or a dialog is in use: a sheet opening over it would take its keys. */
const inUse = () => document.activeElement?.matches(TYPED_IN) || document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]') !== null;

type SheetWorkspaceProps = Pick<Props, "workspace" | "workspaces"> & {
  watched: ReturnType<typeof useWatchedSwitch>;
  message: React.Ref<HTMLDivElement>;
};

/** Below sm the top bar has no room for the workspace: it is here instead. A switch's failure shows at any width. */
function SheetWorkspace({ workspace, workspaces, watched, message }: SheetWorkspaceProps) {
  return (
    <div className={cn("flex shrink-0 flex-col gap-2 border-b px-3 py-2", !watched.error && "sm:hidden")}>
      {watched.error && (
        <div ref={message} tabIndex={-1} className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <FormError message={watched.error} />
        </div>
      )}
      {watched.unconfirmed ? (
        // No name and no check mark: either could be the wrong workspace.
        <Button variant="outline" onClick={() => window.location.reload()}>
          Reload
        </Button>
      ) : (
        <>
          <div className="flex [&>span]:px-2 [&>span]:wrap-anywhere [&>span]:whitespace-normal">
            <WorkspaceSwitcher workspace={workspace} workspaces={workspaces} watched={watched} />
          </div>
          {watched.pending && (
            <p role="status" className="px-2 text-sm text-muted-foreground">
              Switching workspace…
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** The drawer below md. A switch that fails, or gets no answer, is shown in it: it opens again if it was closed and nothing is in use. */
function NavSheet({ open, onOpenChange, logo, nav, workspace, workspaces }: NavSheetProps) {
  const watched = useWatchedSwitch();
  const message = useRef<HTMLDivElement>(null);
  // Somebody busy elsewhere is left alone: the message waits here until they open the menu.
  useEffect(() => {
    if (watched.error && !inUse()) onOpenChange(true);
  }, [watched.error, onOpenChange]);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="left" initialFocus={message} className="w-64 gap-0 overflow-y-auto bg-sidebar p-0">
        <div className="flex h-14 shrink-0 items-center border-b px-4">
          <SheetTitle>{logo}</SheetTitle>
        </div>
        <SheetWorkspace workspace={workspace} workspaces={workspaces} watched={watched} message={message} />
        <SidebarNav sections={nav} onNavigate={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  );
}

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

        <NavSheet open={mobileOpen} onOpenChange={setMobileOpen} logo={logo} nav={nav} workspace={workspace} workspaces={workspaces} />

        <main className="min-w-0 flex-1 overflow-y-auto bg-background">{children}</main>
      </div>
    </div>
  );
}
