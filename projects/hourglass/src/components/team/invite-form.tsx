"use client";

import { CircleCheck } from "lucide-react";
import { startTransition, useActionState, useState, useSyncExternalStore } from "react";
import { inviteMember } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormError, Input, Label, NativeSelect } from "@/components/ui/input";
import { CopyLinkButton } from "./copy-link-button";

/** The origin the invite links are written with; empty while the server renders. */
export const useOrigin = () =>
  useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );

/** Inviting is one compact row above the list. What was typed stays when the server refuses it. */
export function InviteForm() {
  const [state, action, pending] = useActionState(inviteMember, undefined);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state?.inviteToken) setEmail("");
  }
  const origin = useOrigin();
  const link = state?.inviteToken ? `${origin}/invite/${state.inviteToken}` : null;

  return (
    <section aria-label="Invite a member" className="@container flex flex-col gap-2">
      <form
        action={action}
        // Submitted by hand: React empties a form after its action, which would throw away a refused address.
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          startTransition(() => action(data));
        }}
        aria-busy={pending || undefined}
        className="flex flex-wrap items-end gap-2"
      >
        <div className="flex min-w-0 flex-[1_1_100%] flex-col gap-1 @[480px]:flex-[1_1_14rem] @[640px]:max-w-80">
          <Label htmlFor="invite-email" className="@max-[480px]:sr-only">
            Add new member
          </Label>
          <Input id="invite-email" name="email" type="email" placeholder="Invite by email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="flex flex-1 flex-col gap-1 @[480px]:w-32 @[480px]:flex-none">
          <Label htmlFor="invite-role" className="@max-[480px]:sr-only">
            Role
          </Label>
          <NativeSelect id="invite-role" name="role" value={role} onChange={(e) => setRole(e.target.value)} className="w-full">
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </NativeSelect>
        </div>
        <Button type="submit" pending={pending} className="w-24">
          Invite
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">Admins manage clients, projects, tags and the team. Members track time.</p>
      <FormError message={state?.error} />
      {link && (
        <div className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
          <p role="status" className="flex items-center gap-2">
            <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
            {state?.ok}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code data-testid="invite-link" className="min-w-0 flex-1 rounded-md bg-muted px-2 py-1.5 text-xs break-all select-all">
              {link}
            </code>
            <CopyLinkButton key={link} link={link} label="Copy link to the new invite" />
          </div>
        </div>
      )}
    </section>
  );
}
