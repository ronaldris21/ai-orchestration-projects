"use client";

import { useActionState } from "react";
import { logOutOtherDevicesAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/input";

export function OtherDevicesForm() {
  const [state, action, pending] = useActionState(logOutOtherDevicesAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4 rounded-lg border bg-background p-6">
      <h2 className="text-lg font-semibold">Sessions</h2>
      <p className="text-sm text-muted-foreground">Signed in on another computer or phone? End every session except this one.</p>
      <FormError message={state?.error} />
      {state?.ok && (
        <p role="status" className="rounded-md bg-primary/10 px-3 py-2 text-sm">
          {state.ok}
        </p>
      )}
      <div>
        <Button type="submit" size="lg" variant="outline" disabled={pending}>
          Log out other devices
        </Button>
      </div>
    </form>
  );
}
