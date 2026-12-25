"use client";

import { CircleCheck, UserPlus } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { inviteMember } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FormError, Input, Label, NativeSelect } from "@/components/ui/input";
import { actionFailure, failureText } from "@/lib/action-failure";
import { CopyLink, useInviteLink } from "./copy-link";

/** Below 640px the dialog is a sheet on the bottom edge. */
const SHEET =
  "max-h-[calc(100dvh-2rem)] overflow-y-auto max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[max(1.25rem,env(safe-area-inset-bottom))] max-sm:data-ending-style:translate-y-10 max-sm:data-ending-style:scale-100 max-sm:data-starting-style:translate-y-10 max-sm:data-starting-style:scale-100";

type Made = { email: string; token: string; message: string };

/** The invite being written and the one just made. A refusal or a lost answer keeps what was typed. */
function useInvite(say: (message: string) => void) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const form = new FormData();
      form.set("email", email);
      form.set("role", role);
      try {
        const r = await inviteMember(undefined, form);
        if (!r?.inviteToken) return setError(r?.error ?? "The invite was not created. Try again.");
        setMade({ email: email.trim().toLowerCase(), token: r.inviteToken, message: r.ok ?? "Invite created." });
        setEmail("");
        // The next person is not an admin because the last one was.
        setRole("member");
      } catch (err) {
        setError(failureText(await actionFailure(err), { tried: "create the invite", done: "the invite was created" }));
      }
    });
  }

  return {
    email,
    role,
    error,
    made,
    pending,
    /** A request is on its way and nothing has been heard of it yet. */
    waiting: pending && !made && !error,
    submit,
    say,
    setRole,
    another: () => setMade(null),
    /** A new dialog starts empty: the last link may have been revoked since. */
    reset() {
      setEmail("");
      setRole("member");
      setError(null);
      setMade(null);
    },
    setEmail(value: string) {
      setEmail(value);
      setError(null);
    },
  };
}

type Invite = ReturnType<typeof useInvite>;

function InviteForm({ invite }: { invite: Invite }) {
  return (
    <form onSubmit={invite.submit} aria-busy={invite.pending || undefined} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="invite-email">Add new member</Label>
        <Input id="invite-email" type="email" placeholder="name@company.com" required autoFocus value={invite.email} onChange={(e) => invite.setEmail(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="invite-role">Role</Label>
        <NativeSelect id="invite-role" aria-describedby="invite-role-help" value={invite.role} onChange={(e) => invite.setRole(e.target.value)} className="w-full">
          <option value="member">Member</option>
          <option value="admin">Admin</option>
        </NativeSelect>
        <p id="invite-role-help" className="text-xs text-muted-foreground">
          Admins manage clients, projects, tags and the team. Members track time.
        </p>
      </div>
      <FormError message={invite.error} />
      <Button type="submit" size="lg" pending={invite.pending} className="w-full sm:w-auto sm:self-end">
        Create invite
      </Button>
    </form>
  );
}

function InviteMade({ invite, made }: { invite: Invite; made: Made }) {
  const link = useInviteLink(made.token);
  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="flex items-start gap-2">
        <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
        <span className="min-w-0 wrap-anywhere">
          {made.message} It is for {made.email}.
        </span>
      </p>
      <code data-testid="invite-link" className="rounded-md bg-muted px-2 py-1.5 text-xs break-all select-all">
        {link}
      </code>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={invite.another}>
          Invite another
        </Button>
        <CopyLink token={made.token} email={made.email} onCopied={invite.say} />
      </div>
    </div>
  );
}

/** The one way to invite: a button in the header, and the dialog that makes the invite and hands over its link. */
export function InviteDialog({ say }: { say: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const invite = useInvite(say);

  function change(next: boolean) {
    // The answer to a request on its way would have nowhere to show.
    if (!next && invite.waiting) return;
    if (next) invite.reset();
    setOpen(next);
  }

  return (
    <>
      <Button ref={trigger} type="button" size="lg" className="ml-auto h-9" onClick={() => change(true)}>
        <UserPlus aria-hidden /> Invite
      </Button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent className={SHEET} finalFocus={trigger}>
          <DialogTitle className="pr-8">Invite a member</DialogTitle>
          {invite.made ? <InviteMade invite={invite} made={invite.made} /> : <InviteForm invite={invite} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
