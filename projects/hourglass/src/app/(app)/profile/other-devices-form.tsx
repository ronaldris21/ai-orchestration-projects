"use client";

import { useActionState } from "react";
import { logOutOtherDevicesAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormStatus } from "./form-status";

export function OtherDevicesForm() {
  const [state, action, pending] = useActionState(logOutOtherDevicesAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4 rounded-lg border bg-background p-6">
      <h2 className="text-lg font-semibold">Sessions</h2>
      <p className="text-sm text-muted-foreground">Signed in on another computer or phone? End every session except this one.</p>
      <FormStatus state={state} />
      <div>
        <Button type="submit" size="lg" variant="outline" disabled={pending}>
          Log out other devices
        </Button>
      </div>
    </form>
  );
}
