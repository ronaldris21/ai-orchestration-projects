"use client";

import { CircleCheck, X } from "lucide-react";
import { useState, useSyncExternalStore, useTransition } from "react";
import { inviteMember, type ActionState } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormError, Input, Label, NativeSelect } from "@/components/ui/input";
import { UNREACHABLE } from "@/components/catalog/safe-action";
import { CopyLinkButton } from "./copy-link-button";
import { ROLE_HELP } from "./roles";

type Sent = { email: string; token: string };

/** The action's answer as a state; a thrown network error becomes a message, so the typed email stays. */
async function send(form: FormData): Promise<ActionState> {
  try {
    return await inviteMember(undefined, form);
  } catch {
    return { error: UNREACHABLE };
  }
}

/** Inviting as one compact row: email, role, Invite. The new link shows under it until dismissed. */
export function InviteForm({ emailRef }: { emailRef: React.RefObject<HTMLInputElement | null> }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await send(form);
      setError(result?.error ?? null);
      if (!result?.inviteToken) return;
      setSent({ email: email.trim(), token: result.inviteToken });
      setEmail("");
    });
  }

  return (
    <section aria-label="Invite a member" className="flex min-w-0 flex-1 basis-full flex-col gap-2 lg:basis-96">
      <form onSubmit={submit} aria-busy={pending || undefined} className="flex flex-wrap items-center gap-2">
        <Label htmlFor="invite-email" className="sr-only">
          Add new member
        </Label>
        <Input
          ref={emailRef}
          id="invite-email"
          name="email"
          type="email"
          placeholder="Invite by email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="basis-full sm:max-w-72 sm:flex-1 sm:basis-48"
        />
        <Label htmlFor="invite-role" className="sr-only">
          Role
        </Label>
        <NativeSelect id="invite-role" name="role" value={role} onChange={(e) => setRole(e.target.value)} aria-describedby="invite-role-help" className="flex-1 sm:w-32 sm:flex-none">
          <option value="member">Member</option>
          <option value="admin">Admin</option>
        </NativeSelect>
        <Button type="submit" pending={pending} className="w-20">
          Invite
        </Button>
      </form>
      <p id="invite-role-help" className="text-xs text-muted-foreground">
        {role === "admin" ? `Admin: ${ROLE_HELP.admin}` : `Member: ${ROLE_HELP.member}`}
      </p>
      <FormError message={error} />
      {sent && <InviteLink sent={sent} onDismiss={() => setSent(null)} />}
    </section>
  );
}

function InviteLink({ sent, onDismiss }: { sent: Sent; onDismiss: () => void }) {
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );
  return (
    <div className="flex flex-col gap-2 rounded-md border bg-card p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <p role="status" className="flex min-w-0 items-center gap-2">
          <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
          <span className="min-w-0 break-words">Invite created for {sent.email}. Share the link with them.</span>
        </p>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={onDismiss}>
          <X />
        </Button>
      </div>
      <code data-testid="invite-link" className="rounded-md bg-muted px-2 py-1.5 text-xs break-all select-all">
        {`${origin}/invite/${sent.token}`}
      </code>
      <div className="flex justify-end">
        <CopyLinkButton token={sent.token} email={sent.email} />
      </div>
    </div>
  );
}
