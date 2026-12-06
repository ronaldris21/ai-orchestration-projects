"use client";

import { Check, ChevronDown, LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { logOut } from "@/app/(auth)/actions";
import { switchWorkspace } from "@/app/(app)/actions";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

type Ws = { id: string; name: string };

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase() || "?";
}

const menu = "absolute z-50 mt-2 min-w-56 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md";
const item = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted";

/** The workspace name, plus a switcher when the user belongs to more than one workspace. */
export function WorkspaceSwitcher({ workspace, workspaces }: { workspace: Ws; workspaces: Ws[] }) {
  if (workspaces.length < 2) {
    return (
      <span data-testid="workspace-name" className="font-medium text-foreground">
        {workspace.name}
      </span>
    );
  }
  return (
    <details className="relative" data-testid="workspace-switcher">
      <summary className="flex cursor-pointer list-none items-center gap-1 rounded-md px-2 py-1 font-medium text-foreground hover:bg-muted [&::-webkit-details-marker]:hidden">
        <span data-testid="workspace-name">{workspace.name}</span>
        <ChevronDown className="size-4" aria-hidden />
        <span className="sr-only">Switch workspace</span>
      </summary>
      <div className={menu} role="menu">
        <p className="px-2 py-1 text-xs font-semibold text-muted-foreground uppercase">Workspaces</p>
        {workspaces.map((w) => (
          <form key={w.id} action={switchWorkspace}>
            <input type="hidden" name="workspaceId" value={w.id} />
            <button type="submit" role="menuitem" className={item}>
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
      <summary className="flex cursor-pointer list-none rounded-full [&::-webkit-details-marker]:hidden" aria-label="Account menu">
        <Avatar className="size-8">
          <AvatarFallback className="bg-primary text-xs text-primary-foreground">{initials(user.name)}</AvatarFallback>
        </Avatar>
      </summary>
      <div className={`${menu} right-0`} role="menu">
        <div className="border-b px-2 py-2">
          <p className="truncate text-sm font-medium">{user.name}</p>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
        </div>
        <Link href="/profile" role="menuitem" className={item}>
          <UserRound className="size-4" aria-hidden /> Profile
        </Link>
        <form action={logOut}>
          <button type="submit" role="menuitem" className={item}>
            <LogOut className="size-4" aria-hidden /> Log out
          </button>
        </form>
      </div>
    </details>
  );
}
