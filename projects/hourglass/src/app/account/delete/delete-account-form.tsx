"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import { deleteAccountAction } from "@/app/account/actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormError, Input, Label } from "@/components/ui/input";
import { PASSWORD_MAX } from "@/lib/login-input";
import { cn } from "@/lib/utils";
import type { Listed } from "@/server/account-deletion";

/**
 * `listed`: the account and the workspaces that go, as the page names them. The server refuses when they differ from
 * what it would delete. `blocked`: what has to be done first, in place of the form. It can appear as the answer to a press, when somebody
 * joined a workspace meanwhile, so the refusal stays above it.
 */
export function DeleteAccountForm({ listed, blocked, children }: { listed: Listed; blocked: React.ReactNode; children: React.ReactNode }) {
  const [state, action, pending] = useActionState(deleteAccountAction, undefined);
  const password = useRef<HTMLInputElement>(null);
  const refusal = useRef<HTMLDivElement>(null);
  const isBlocked = Boolean(blocked);
  useEffect(() => {
    if (state) (password.current ?? refusal.current)?.focus();
  }, [state, isBlocked]);

  const cancel = (
    <Link href="/profile" className={cn(buttonVariants({ variant: "outline", size: "lg" }))}>
      Keep my account
    </Link>
  );
  if (blocked) {
    return (
      <>
        <div ref={refusal} tabIndex={-1} data-testid="deletion-refused" className="rounded-md outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-ring">
          <FormError message={state?.error} />
        </div>
        {blocked}
        {cancel}
      </>
    );
  }
  return (
    <>
      {children}
      <form action={action} className="flex flex-col gap-4">
        <input type="hidden" name="account" value={listed.account} />
        {listed.goes.map((id) => (
          <input key={id} type="hidden" name="goes" value={id} />
        ))}
        <FormError message={state?.error} id="delete-refused" />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">Your password</Label>
          <Input
            ref={password}
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            maxLength={PASSWORD_MAX}
            readOnly={pending}
            aria-invalid={state?.wrongPassword ? true : undefined}
            aria-describedby={state ? "delete-refused" : undefined}
          />
        </div>
        <Button type="submit" size="lg" variant="destructive-solid" pending={pending}>
          Delete my account
        </Button>
        {cancel}
      </form>
    </>
  );
}
