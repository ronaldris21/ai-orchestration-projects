"use client";

import { CircleCheck } from "lucide-react";
import { useActionState, useState, useSyncExternalStore } from "react";
import { inviteMember } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormError, Input, Label, NativeSelect } from "@/components/ui/input";
import { CopyLink } from "./copy-link";

/** One compact row: the address, the role, Invite. A refusal keeps what was typed. */
export function InviteForm() {
  const [state, action, pending] = useActionState(inviteMember, undefined);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [answered, setAnswered] = useState({ state, count: 0 });
  if (answered.state !== state) {
    setAnswered({ state, count: answered.count + 1 });
    if (state?.inviteToken) setEmail("");
  }
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );
  const link = state?.inviteToken ? `${origin}/invite/${state.inviteToken}` : null;
  return (
    <section aria-label="Invite a member" data-ux="page-toolbar" className="@container flex flex-col gap-2">
      <form action={action} aria-busy={pending || undefined} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 @[640px]:flex @[640px]:items-center">
        <Label htmlFor="invite-email" className="col-span-2 whitespace-nowrap">
          Add new member
        </Label>
        <Input id="invite-email" name="email" type="email" placeholder="name@company.com" required value={email} onChange={(e) => setEmail(e.target.value)} className="col-span-2 @[640px]:max-w-80" />
        <div className="flex items-center gap-2">
          <Label htmlFor="invite-role">Role</Label>
          {/* React resets a form after its action, and a select then falls back to its first default: the key remounts it on
              each answer with the role the person picked. */}
          <NativeSelect key={answered.count} id="invite-role" name="role" defaultValue={role} onChange={(e) => setRole(e.target.value)} className="min-w-28">
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </NativeSelect>
        </div>
        <Button type="submit" pending={pending} className="min-w-20">
          Invite
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">Admins manage clients, projects, tags and the team. Members track time.</p>
      <FormError message={state?.error} />
      {link && (
        <div className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm shadow-xs">
          <p role="status" className="flex items-center gap-2">
            <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
            {state?.ok}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code data-testid="invite-link" className="min-w-0 flex-1 rounded-md bg-muted px-2 py-1.5 text-xs break-all select-all">
              {link}
            </code>
            <CopyLink token={state!.inviteToken!} />
          </div>
        </div>
      )}
    </section>
  );
}
