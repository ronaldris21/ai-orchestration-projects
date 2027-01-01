"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FormError, Input, Label } from "@/components/ui/input";
import { signUp } from "../actions";
import { LateScriptsNotice } from "./late-scripts-notice";

type Props = { invite?: { token: string; workspaceName: string; email: string }; footnote?: React.ReactNode };

export function SignupForm({ invite, footnote }: Props) {
  // The browser's time zone becomes the profile default; it can be changed later on the profile page.
  const [state, action, pending] = useActionState((prev: Awaited<ReturnType<typeof signUp>>, form: FormData) => {
    form.set("timezone", Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    return signUp(prev, form);
  }, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{invite ? `Join ${invite.workspaceName}` : "Create your account"}</h1>
      <FormError message={state?.error} />
      {invite && <input type="hidden" name="invite" value={invite.token} />}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="name">Your name</Label>
        <Input id="name" name="name" autoComplete="name" required maxLength={80} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required defaultValue={invite?.email} readOnly={!!invite} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
        <p className="text-xs text-muted-foreground">At least 8 characters.</p>
      </div>
      {!invite && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="workspace">Workspace name</Label>
          <Input id="workspace" name="workspace" required maxLength={80} placeholder="e.g. Acme Studio" />
        </div>
      )}
      <div>
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {pending ? "Creating account…" : "Create account"}
        </Button>
        <LateScriptsNotice />
      </div>
      {footnote}
      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link className="font-medium text-primary hover:underline" href={invite ? `/login?next=/invite/${invite.token}` : "/login"}>
          Log in
        </Link>
      </p>
    </form>
  );
}
