"use client";

import { useActionState, useRef, useState } from "react";
import { renameWorkspaceAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label } from "@/components/ui/input";

export function WorkspaceNameForm({ name, canEdit }: { name: string; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const editRef = useRef<HTMLButtonElement>(null);
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof renameWorkspaceAction>>, form: FormData) => {
    const res = await renameWorkspaceAction(prev, form);
    if (res?.ok) close();
    return res;
  }, undefined);

  // The Edit button is not rendered while editing, so focus goes back to it once the form closes.
  function close() {
    setEditing(false);
    requestAnimationFrame(() => editRef.current?.focus());
  }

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
          <Button ref={editRef} variant="outline" onClick={() => setEditing(true)}>
            Edit
          </Button>
        )}
      </div>
    );
  }
  return (
    <form action={action} aria-busy={pending || undefined} className="flex min-w-0 flex-1 flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="workspace-name">Workspace name</Label>
        <Input
          id="workspace-name"
          name="name"
          defaultValue={name}
          required
          maxLength={80}
          autoFocus
          aria-invalid={state?.error ? true : undefined}
          aria-describedby={state?.error ? "workspace-name-error" : undefined}
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
          }}
          className="min-w-60 max-w-sm"
        />
        <FieldError id="workspace-name-error" message={state?.error} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" pending={pending}>
          Save
        </Button>
        <Button type="button" variant="ghost" onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
