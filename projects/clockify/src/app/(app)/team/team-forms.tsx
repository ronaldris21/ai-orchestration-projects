"use client";

import { useActionState, useSyncExternalStore } from "react";
import { changeMemberRole, inviteMember, removeMemberAction, revokeInviteAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormError, Input, Label, NativeSelect } from "@/components/ui/input";

export function InviteForm() {
  const [state, action, pending] = useActionState(inviteMember, undefined);
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );
  const link = state?.inviteToken ? `${origin}/invite/${state.inviteToken}` : null;
  return (
    <section className="rounded-lg border bg-background p-4">
      <form action={action} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-1 flex-col gap-1.5">
          <Label htmlFor="invite-email">Add new member</Label>
          <Input id="invite-email" name="email" type="email" placeholder="name@company.com" required />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="invite-role">Role</Label>
          <NativeSelect id="invite-role" name="role" defaultValue="member">
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </NativeSelect>
        </div>
        <Button type="submit" size="lg" disabled={pending}>
          Invite
        </Button>
      </form>
      <div className="mt-3 flex flex-col gap-2">
        <FormError message={state?.error} />
        {link && (
          <div className="rounded-md bg-primary/10 px-3 py-2 text-sm" role="status">
            <p>{state?.ok}</p>
            <code data-testid="invite-link" className="break-all text-xs">
              {link}
            </code>
          </div>
        )}
      </div>
    </section>
  );
}

export function MemberActions({ userId, name, role }: { userId: string; name: string; role: "admin" | "member" }) {
  const [roleState, roleAction, rolePending] = useActionState(changeMemberRole, undefined);
  const [removeState, removeAction, removePending] = useActionState(removeMemberAction, undefined);
  const error = roleState?.error ?? removeState?.error;
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center justify-end gap-2">
        <form action={roleAction} className="flex items-center gap-2">
          <input type="hidden" name="userId" value={userId} />
          {/* Keyed on the saved role: React resets the form after the action, and an uncontrolled select would fall back
              to the role it was first rendered with. A new key remounts it with the role the server now reports. */}
          <NativeSelect key={role} name="role" defaultValue={role} aria-label={`Role for ${name}`} className="h-8">
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </NativeSelect>
          <Button type="submit" variant="outline" disabled={rolePending}>
            Save
          </Button>
        </form>
        <form
          action={removeAction}
          onSubmit={(e) => {
            if (!confirm(`Remove ${name} from this workspace?`)) e.preventDefault();
          }}
        >
          <input type="hidden" name="userId" value={userId} />
          <Button type="submit" variant="destructive" disabled={removePending} aria-label={`Remove ${name}`}>
            Remove
          </Button>
        </form>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function RevokeInvite({ inviteId }: { inviteId: string }) {
  return (
    <form action={revokeInviteAction}>
      <input type="hidden" name="inviteId" value={inviteId} />
      <Button type="submit" variant="ghost" size="sm">
        Revoke
      </Button>
    </form>
  );
}
