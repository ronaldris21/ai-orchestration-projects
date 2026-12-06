"use client";

import { useActionState, useState } from "react";
import { renameWorkspaceAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function WorkspaceNameForm({ name, canEdit }: { name: string; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof renameWorkspaceAction>>, form: FormData) => {
    const res = await renameWorkspaceAction(prev, form);
    if (res?.ok) setEditing(false);
    return res;
  }, undefined);

  if (!editing) {
    return (
      <div className="flex min-w-0 flex-1 items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">Workspace name</p>
          <p className="truncate text-lg font-semibold" data-testid="settings-workspace-name">
            {name}
          </p>
        </div>
        {canEdit && (
          <Button variant="outline" onClick={() => setEditing(true)}>
            Edit
          </Button>
        )}
      </div>
    );
  }
  return (
    <form action={action} className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
      <Input name="name" defaultValue={name} aria-label="Workspace name" required maxLength={80} autoFocus className="sm:max-w-sm" />
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          Save
        </Button>
        <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </div>
      {state?.error && <p className="text-sm text-destructive">{state.error}</p>}
    </form>
  );
}
