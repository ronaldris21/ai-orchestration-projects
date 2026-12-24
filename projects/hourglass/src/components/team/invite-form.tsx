"use client";

import { ChevronDown } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { inviteMember } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";

export type Invited = { email: string; token: string; message: string };

/** The invite being written and the last one made. A refusal or a failed request leaves what was typed in place. */
export function useInvite() {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<Invited | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const form = new FormData();
      form.set("email", email);
      form.set("role", role);
      try {
        const r = await inviteMember(undefined, form);
        if (!r?.inviteToken) return setError(r?.error ?? "The invite was not created. Try again.");
        setError(null);
        setMade({ email: email.trim().toLowerCase(), token: r.inviteToken, message: r.ok ?? "Invite created." });
        setEmail("");
      } catch (err) {
        unstable_rethrow(err);
        setError("The invite was not created. Check your connection and try again.");
      }
    });
  }

  return {
    email,
    role,
    error,
    made,
    pending,
    submit,
    setRole,
    dismiss: () => setMade(null),
    setEmail(value: string) {
      setEmail(value);
      setError(null);
    },
  };
}

/** Inviting, as one compact row next to the title. */
export function InviteForm({ invite }: { invite: ReturnType<typeof useInvite> }) {
  return (
    <form onSubmit={invite.submit} aria-busy={invite.pending || undefined} className="flex min-w-0 basis-full flex-wrap items-center gap-x-2 gap-y-1 md:basis-auto md:flex-nowrap">
      <Label htmlFor="invite-email" className="basis-full text-xs whitespace-nowrap md:basis-auto md:text-sm">
        Add new member
      </Label>
      <Input id="invite-email" type="email" placeholder="name@company.com" required value={invite.email} onChange={(e) => invite.setEmail(e.target.value)} className="min-w-0 flex-1 basis-32 md:w-56 md:flex-none" />
      <Label htmlFor="invite-role" className="sr-only">
        Role
      </Label>
      {/* Drawn like the role control of the rows below. */}
      <span className="relative flex">
        <NativeSelect id="invite-role" value={invite.role} onChange={(e) => invite.setRole(e.target.value)} className="w-24 appearance-none pr-7 pl-2.5 font-medium">
          <option value="member">Member</option>
          <option value="admin">Admin</option>
        </NativeSelect>
        <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2" />
      </span>
      <Button type="submit" size="lg" pending={invite.pending} className="h-9">
        Invite
      </Button>
    </form>
  );
}
