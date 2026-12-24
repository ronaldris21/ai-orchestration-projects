"use client";

import { Check, ChevronDown, LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { logOut } from "@/app/(auth)/actions";
import { switchWorkspace } from "@/app/(app)/actions";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { initials } from "@/lib/initials";
import { menuItem, menuSurface } from "./menu-styles";

type Ws = { id: string; name: string };

const summaryRing =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card";

/** The workspace name, plus a switcher when the user belongs to more than one workspace. */
export function WorkspaceSwitcher({ workspace, workspaces }: { workspace: Ws; workspaces: Ws[] }) {
  if (workspaces.length < 2) {
    return (
      <span data-testid="workspace-name" title={workspace.name} className="truncate font-medium text-foreground">
        {workspace.name}
      </span>
    );
  }
  return (
    <details className="relative min-w-0" data-testid="workspace-switcher">
      <summary className={`flex h-8 cursor-pointer list-none items-center gap-1 rounded-md px-2 font-medium text-foreground hover:bg-accent hover:text-accent-foreground ${summaryRing} [&::-webkit-details-marker]:hidden`}>
        <span data-testid="workspace-name" title={workspace.name} className="truncate">
          {workspace.name}
        </span>
        <ChevronDown className="size-4 shrink-0" aria-hidden />
        <span className="sr-only">Switch workspace</span>
      </summary>
      <div className={menuSurface} role="menu">
        <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Workspaces</p>
        {workspaces.map((w) => (
          <form key={w.id} action={switchWorkspace}>
            <input type="hidden" name="workspaceId" value={w.id} />
            <button type="submit" role="menuitem" className={menuItem}>
              <Check className={w.id === workspace.id ? "size-4" : "size-4 invisible"} aria-hidden />
              {w.name}
            </button>
          </form>
        ))}
      </div>
    </details>
  );
}

export function UserMenu({ user }: { user: { name: string; email: string } }) {
  return (
    <details className="relative ml-1" data-testid="user-menu">
      <summary className={`flex cursor-pointer list-none rounded-full ${summaryRing} [&::-webkit-details-marker]:hidden`} aria-label="Account menu">
        <Avatar className="size-8">
          <AvatarFallback className="bg-primary text-xs text-primary-foreground">{initials(user.name)}</AvatarFallback>
        </Avatar>
      </summary>
      <div className={`${menuSurface} right-0`} role="menu">
        <div className="mb-1 border-b px-2 py-2">
          <p className="truncate text-sm font-medium">{user.name}</p>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
        </div>
        <Link href="/profile" role="menuitem" className={menuItem}>
          <UserRound className="size-4" aria-hidden /> Profile
        </Link>
        <form action={logOut}>
          <button type="submit" role="menuitem" className={menuItem}>
            <LogOut className="size-4" aria-hidden /> Log out
          </button>
        </form>
      </div>
    </details>
  );
}
