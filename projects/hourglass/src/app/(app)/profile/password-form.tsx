"use client";

import { useActionState, useEffect, useRef } from "react";
import { changePasswordAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormError, Input, Label } from "@/components/ui/input";

export function PasswordForm() {
  const [state, action, pending] = useActionState(changePasswordAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);
  return (
    <form ref={formRef} action={action} className="flex flex-col gap-4 rounded-lg border bg-background p-6">
      <h2 className="text-lg font-semibold">Password</h2>
      <FormError message={state?.error} />
      {state?.ok && (
        <p role="status" className="rounded-md bg-primary/10 px-3 py-2 text-sm">
          {state.ok}
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="currentPassword">Current password</Label>
        <Input id="currentPassword" name="currentPassword" type="password" autoComplete="current-password" required maxLength={128} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="newPassword">New password</Label>
        <Input id="newPassword" name="newPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="confirmPassword">Confirm new password</Label>
        <Input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={128} />
      </div>
      <div>
        <Button type="submit" size="lg" disabled={pending}>
          Change password
        </Button>
      </div>
    </form>
  );
}
