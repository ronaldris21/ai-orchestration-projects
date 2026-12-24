"use client";

import { CircleCheck } from "lucide-react";
import { useActionState, useState, useSyncExternalStore } from "react";
import { inviteMember, type ActionState } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormError, Input, Label, NativeSelect } from "@/components/ui/input";
import { CopyLink } from "./copy-link";

const useOrigin = () =>
  useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );

/** Email, role and Invite in one row, then the new invite's link to hand over. Its parts sit in the title row's flow. */
export function InviteForm() {
  const [state, action, pending] = useActionState(inviteMember, undefined);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    // A created invite empties the field; a refused one keeps what was typed.
    if (state?.inviteToken) setEmail("");
  }

  return (
    <>
      <form
        action={action}
        // React empties a form after its action; what was typed has to survive a refusal.
        onReset={(e) => e.preventDefault()}
        aria-label="Invite a member"
        aria-busy={pending || undefined}
        className="flex w-full flex-wrap items-center gap-2 md:w-auto"
      >
        <Label htmlFor="invite-email" className="sr-only">
          Add new member
        </Label>
        <Input id="invite-email" name="email" type="email" placeholder="Email to invite" required value={email} onChange={(e) => setEmail(e.target.value)} className="min-w-52 flex-1 max-sm:basis-full md:w-64 md:flex-none" />
        <Label htmlFor="invite-role" className="sr-only">
          Role
        </Label>
        <NativeSelect id="invite-role" name="role" value={role} onChange={(e) => setRole(e.target.value)} className="w-28 max-sm:flex-1">
          <option value="member">Member</option>
          <option value="admin">Admin</option>
        </NativeSelect>
        <Button type="submit" pending={pending}>
          Invite
        </Button>
      </form>
      <InviteResult state={state} />
    </>
  );
}

/** The refusal, or the new invite's link to hand over. It takes the whole width under the title row. */
function InviteResult({ state }: { state: ActionState }) {
  const origin = useOrigin();
  if (!state?.error && !state?.inviteToken) return null;
  return (
    <div className="flex basis-full flex-col gap-2">
      <FormError message={state.error} />
      {state.inviteToken && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card p-3 text-sm" role="status">
          <p className="flex items-center gap-2">
            <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
            {state.ok}
          </p>
          <code data-testid="invite-link" className="min-w-0 flex-1 basis-60 rounded-md bg-muted px-2 py-1.5 text-xs break-all select-all">
            {origin && `${origin}/invite/${state.inviteToken}`}
          </code>
          <CopyLink token={state.inviteToken} />
        </div>
      )}
    </div>
  );
}
