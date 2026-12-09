"use client";

import { useActionState, useEffect } from "react";
import { changePasswordAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { PASSWORD_CHANGED_MESSAGE } from "@/lib/password-changed";
import { FormStatus } from "./form-status";

export function PasswordForm({ changed }: { changed: boolean }) {
  const [state, action, pending] = useActionState(changePasswordAction, undefined);
  useEffect(() => {
    if (changed) window.history.replaceState(null, "", "/profile");
  }, [changed]);
  return (
    <form action={action} className="flex flex-col gap-4 rounded-lg border bg-background p-6">
      <h2 className="text-lg font-semibold">Password</h2>
      <FormStatus state={state?.error || !changed ? state : { ok: PASSWORD_CHANGED_MESSAGE }} />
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
