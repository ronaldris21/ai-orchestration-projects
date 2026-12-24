"use client";

import { Check, ChevronDown, LoaderCircle, LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { logOut } from "@/app/(auth)/actions";
import { switchWorkspace } from "@/app/(app)/actions";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { menuItem, menuSurface } from "./menu-styles";

type Ws = { id: string; name: string };

const summaryRing =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card";

/** A link chosen in a `<details>` menu closes it, or it stays over the page it opened, and hands the focus back to its button. */
function closeOnLink(e: React.MouseEvent<HTMLElement>) {
  if (!(e.target as Element).closest("a[href]")) return;
  const menu = e.currentTarget.closest("details")!;
  menu.open = false;
  menu.querySelector("summary")!.focus();
}

/**
 * The switch as the navigation sheet sends it, watched: a failure comes back to be shown where the choice was made. A success
 * redirects, which remakes the shell and closes the sheet with it.
 */
export function useWatchedSwitch() {
  const [failed, action, pending] = useActionState(async (_: boolean, form: FormData) => {
    try {
      await switchWorkspace(form);
    } catch (err) {
      unstable_rethrow(err);
      return true;
    }
    return false;
  }, false);
  return { action, pending, error: failed && !pending ? "Couldn't switch workspace. Try again." : null };
}

/** `waiting` is given where the switch is watched: the chosen item then shows it is working, and no item sends until the answer. */
function WorkspaceItem({ name, current, waiting }: { name: string; current: boolean; waiting?: boolean }) {
  const { pending } = useFormStatus();
  const working = waiting !== undefined && pending;
  const Icon = working ? LoaderCircle : Check;
  return (
    // aria-disabled, not disabled: the pressed item keeps the focus while it waits and after a failure.
    <button
      type="submit"
      role="menuitem"
      aria-current={current || undefined}
      aria-busy={working || undefined}
      aria-disabled={waiting || undefined}
      onClick={(e) => waiting && e.preventDefault()}
      className={cn(menuItem, "aria-disabled:cursor-default aria-disabled:opacity-60 aria-busy:opacity-100")}
    >
      <Icon className={cn("size-4 shrink-0", working ? "animate-spin motion-reduce:animate-none" : !current && "invisible")} aria-hidden />
      <span className="min-w-0 wrap-anywhere">{name}</span>
    </button>
  );
}

type SwitcherProps = { workspace: Ws; workspaces: Ws[]; watched?: ReturnType<typeof useWatchedSwitch> };

/** The workspace name, plus a switcher when the user belongs to more than one workspace. */
export function WorkspaceSwitcher({ workspace, workspaces, watched }: SwitcherProps) {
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
      <div className={menuSurface} role="menu" onClick={closeOnLink}>
        <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Workspaces</p>
        {workspaces.map((w) => (
          <form key={w.id} action={watched?.action ?? switchWorkspace}>
            <input type="hidden" name="workspaceId" value={w.id} />
            <WorkspaceItem name={w.name} current={w.id === workspace.id} waiting={watched?.pending} />
          </form>
        ))}
      </div>
    </details>
  );
}

export function UserMenu({ user }: { user: { name: string; email: string; initials: string } }) {
  return (
    <details className="relative ml-1" data-testid="user-menu">
      <summary className={`flex cursor-pointer list-none rounded-full ${summaryRing} [&::-webkit-details-marker]:hidden`} aria-label="Account menu">
        <Avatar className="size-8">
          <AvatarFallback className="bg-primary text-xs text-primary-foreground">{user.initials}</AvatarFallback>
        </Avatar>
      </summary>
      <div className={`${menuSurface} right-0`} role="menu" onClick={closeOnLink}>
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
