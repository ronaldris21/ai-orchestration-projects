"use client";

import { useState } from "react";
import { restoreWorkspaceAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/input";
import { useRowAction } from "@/components/ui/use-row-action";
import { HOME_HREF } from "@/config/home";
import { localDate } from "@/lib/dates";
import { useFormat } from "@/lib/format/provider";
import type { DeletedWorkspace } from "@/server/workspace-deletion";

const RESTORE = { tried: "restore the workspace", done: "the workspace was restored" };

/** A full page load, so that no page with the workspace from before stays. */
const loadPage = (path: string) => window.location.assign(path);

/** The workspaces the person deleted and can still restore. Nothing without any. */
export function DeletedWorkspaces({ workspaces, leave = loadPage }: { workspaces: DeletedWorkspace[]; leave?: (path: string) => void }) {
  const fmt = useFormat();
  const [pressed, setPressed] = useState<string | null>(null);
  const { error, setError, pending, run } = useRowAction();
  if (workspaces.length === 0) return null;

  function restore(id: string) {
    if (pending) return;
    setPressed(id);
    setError(null);
    const form = new FormData();
    form.set("workspaceId", id);
    run(
      RESTORE,
      async () => {
        const answer = await restoreWorkspaceAction(form);
        return answer.ok ? answer : { ok: false, message: answer.error };
      },
      () => leave(HOME_HREF),
    );
  }

  return (
    <section aria-labelledby="deleted-workspaces" className="flex flex-col gap-4 rounded-lg border bg-background p-6">
      <h2 id="deleted-workspaces" className="text-lg font-semibold">
        Deleted workspaces
      </h2>
      <p className="text-sm text-muted-foreground">Restore a workspace to get it back with its people and everything in it.</p>
      <ul className="divide-y">
        {workspaces.map(({ id, name, purgeAt }) => (
          <li key={id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium wrap-anywhere">{name}</p>
                <p className="text-sm text-muted-foreground">Removed for good on {fmt.date(localDate(purgeAt, fmt.timeZone), { year: true })}</p>
              </div>
              <Button variant="outline" aria-label={`Restore ${name}`} pending={pending && pressed === id} disabled={pending && pressed !== id} onClick={() => restore(id)}>
                Restore
              </Button>
            </div>
            {pressed === id && <FormError message={error} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
