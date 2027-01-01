"use client";

import { Check, ChevronDown, LoaderCircle, LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useActionState, useCallback, useId, useState } from "react";
import { useFormStatus } from "react-dom";
import { logOut } from "@/app/(auth)/actions";
import { switchWorkspace } from "@/app/(app)/actions";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { movingWorkspace } from "@/lib/shown-workspace";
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

/** On the open menu: Up and Down go round the items, Home and End jump to the ends, Escape closes back to the button. */
function moveInMenu(e: React.KeyboardEvent<HTMLDetailsElement>) {
  const menu = e.currentTarget;
  if (!menu.open) return;
  const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const moves: Record<string, number> = { ArrowDown: at + 1, ArrowUp: Math.max(at, 0) - 1, Home: 0, End: -1 };
  const to = moves[e.key];
  if (to !== undefined) items.at(to % items.length)!.focus();
  else if (e.key === "Escape") {
    menu.open = false;
    menu.querySelector("summary")!.focus();
  } else return;
  e.preventDefault();
}

type SwitchedFrom = "bar" | "sheet";
// A switch's redirect re-creates the whole shell, so the switcher that was used is gone: the new shell asks which it was.
let switched: { from: SwitchedFrom; to: string } | null = null;

/** Answers once, and only to a shell that shows the chosen workspace: a switch that ended at the login page moves no focus. */
export function takeSwitchedFrom(shown: string) {
  if (switched?.to !== shown) return null;
  const { from } = switched;
  switched = null;
  return from;
}

const ANSWER_MS = 10_000;
// Next gives a failed action no status. A server that answers "no" throws a plain Error; a lost connection is not one,
// and these two of Next's say only that no usable answer came.
const NO_ANSWER = ["An unexpected response was received from the server.", "Connection closed."];
const saidNo = (err: unknown) => err instanceof Error && err.constructor === Error && !NO_ANSWER.includes(err.message);

/**
 * The switch, watched. A "no" can be sent again. No answer, or none yet after ten seconds, leaves the workspace unknown:
 * only a reload tells.
 */
export function useWatchedSwitch() {
  const [late, setLate] = useState(false);
  const [failed, action, pending] = useActionState(async (_: "refused" | "unconfirmed" | null, form: FormData) => {
    // Not a race: nothing this action returns is rendered until the router has its answer.
    const slow = setTimeout(() => setLate(true), ANSWER_MS);
    try {
      await movingWorkspace(() => switchWorkspace(form));
    } catch (err) {
      unstable_rethrow(err);
      switched = null;
      // `late` stays: taking it back a render before the result shows would say the same message twice.
      if (!saidNo(err)) return "unconfirmed";
      setLate(false);
      return "refused";
    } finally {
      clearTimeout(slow);
    }
    setLate(false);
    return null;
  }, null);
  const unconfirmed = pending ? late : failed === "unconfirmed";
  let error: string | null = null;
  if (unconfirmed) error = "Couldn't confirm the switch. Reload to see which workspace you're in.";
  else if (!pending && failed === "refused") error = "Couldn't switch workspace. Try again.";
  return { action, pending, unconfirmed, error };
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

type SwitcherProps = { workspace: Ws; workspaces: Ws[]; from: "bar" | "sheet"; watched: ReturnType<typeof useWatchedSwitch> };

/** The workspace name, plus a switcher when the user belongs to more than one workspace. */
export function WorkspaceSwitcher({ workspace, workspaces, from, watched }: SwitcherProps) {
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
          <form key={w.id} action={watched.action} onSubmit={() => (switched = { from, to: w.id })}>
            <input type="hidden" name="workspaceId" value={w.id} />
            <WorkspaceItem name={w.name} current={w.id === workspace.id} waiting={watched.pending} />
          </form>
        ))}
      </div>
    </details>
  );
}

// `<details>`, so that it opens, and Log out works, before the scripts load, in every browser the app is built for. The
// role is there because Chrome calls a bare `<summary>` a disclosure triangle, not a button.
export function UserMenu({ user }: { user: { name: string; email: string; initials: string } }) {
  const id = useId();
  const [open, setOpen] = useState<boolean>();
  // Read from the menu once the scripts are here: it may have been opened before them.
  const readOpen = useCallback((menu: HTMLDetailsElement | null) => setOpen(menu?.open), []);
  return (
    <>
      {/* The button is named by this and by its initials, so that the name holds the text it shows. */}
      <span id={`${id}name`} hidden>
        Account menu
      </span>
      <details ref={readOpen} className="relative ml-1" data-testid="user-menu" onToggle={(e) => setOpen(e.currentTarget.open)} onKeyDown={moveInMenu}>
        <summary
          role="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-labelledby={`${id}name ${id}initials`}
          className={`flex cursor-pointer list-none rounded-full ${summaryRing} [&::-webkit-details-marker]:hidden`}
        >
          <Avatar className="size-8">
            <AvatarFallback id={`${id}initials`} className="bg-primary text-xs text-primary-foreground">
              {user.initials}
            </AvatarFallback>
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
    </>
  );
}
