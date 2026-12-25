"use client";

import { useActionState, useEffect, useState } from "react";
import { changePasswordAction, clearPasswordChangedFlash, type ActionState } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { PASSWORD_CHANGED_MESSAGE } from "@/lib/password-changed";
import { FormStatus } from "./form-status";

export function PasswordForm({ changed }: { changed: boolean }) {
  const [state, action, pending] = useActionState(changePasswordAction, undefined);
  const [shown] = useState(changed);
  // CLK-195: an answer goes once the person types again, and the next submit shows its own. The success message is for
  // the arrival only, so dismissing a later error does not bring it back.
  const [dismissed, setDismissed] = useState<ActionState>(undefined);
  const flash = shown ? { ok: PASSWORD_CHANGED_MESSAGE } : undefined;
  const status = state ? (state === dismissed ? undefined : state) : flash;
  useEffect(() => {
    if (changed) void clearPasswordChangedFlash();
  }, [changed]);
  return (
    <form action={action} onInput={() => setDismissed(state)} className="flex flex-col gap-4 rounded-lg border bg-background p-6">
      <h2 className="text-lg font-semibold">Password</h2>
      <FormStatus state={status} />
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
