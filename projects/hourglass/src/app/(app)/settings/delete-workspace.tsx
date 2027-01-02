"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TypedConfirmDialog } from "@/components/ui/typed-confirm-dialog";
import { HOME_HREF } from "@/config/home";
import { attempt } from "@/lib/action-failure";
import { addDays, localDate } from "@/lib/dates";
import { useFormat } from "@/lib/format/provider";
import type { DeleteWorkspaceResult, WorkspaceContents } from "@/server/workspace-deletion";
import { deleteWorkspaceAction } from "./workspace-actions";

const DELETE = { tried: "delete the workspace", done: "the workspace was deleted" };

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** "a, b and c": British English has no comma before "and". */
const LIST = new Intl.ListFormat("en-GB");

function whatGoes({ members, held }: WorkspaceContents, day: string): string {
  const things = LIST.format(held.map((h) => count(h.count, h.one, h.many)));
  return `${count(members, "person loses", "people lose")} access now. ${things} are removed for good on ${day}. Until then you can restore the workspace from your profile.`;
}

/** A full page load, so that no page with the deleted workspace stays. */
const loadPage = (path: string) => window.location.assign(path);

type Props = { workspaceId: string; name: string; contents: WorkspaceContents; graceDays: number; leave?: (path: string) => void };

/** The last section of Settings, for the owner only. */
export function DeleteWorkspace({ workspaceId, name, contents, graceDays, leave = loadPage }: Props) {
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  // Counted when it is asked: the page may have been open for days.
  const [day, setDay] = useState("");

  function ask() {
    setDay(fmt.date(addDays(localDate(new Date(), fmt.timeZone), graceDays), { year: true }));
    setOpen(true);
  }

  async function remove(typed: string): Promise<string | null> {
    const answer = await attempt<DeleteWorkspaceResult | { ok: false; error: string }>(() => deleteWorkspaceAction({ workspaceId, name: typed.trim() }), DELETE, (error) => ({ ok: false, error }));
    if (!answer.ok) return answer.error;
    leave(HOME_HREF);
    return null;
  }

  return (
    <>
      <h2 className="mt-3 text-base font-semibold">Delete workspace</h2>
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-card p-5 shadow-xs">
        <p className="min-w-0 flex-1 basis-56 text-sm text-muted-foreground">Everyone loses access at once. Everything in it is removed for good {graceDays} days later.</p>
        <Button variant="outline" className="text-destructive hover:text-destructive" onClick={ask}>
          Delete workspace
        </Button>
      </div>
      <TypedConfirmDialog open={open} onClose={() => setOpen(false)} title={`Delete ${name}?`} expected={name} inputLabel="Type the workspace's name to confirm" confirmLabel="Delete workspace" run={remove}>
        {whatGoes(contents, day)}
      </TypedConfirmDialog>
    </>
  );
}
