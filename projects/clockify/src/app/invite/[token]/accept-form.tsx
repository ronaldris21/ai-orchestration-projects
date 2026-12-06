"use client";

import { useActionState } from "react";
import { acceptInviteAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/input";

export function AcceptInviteForm({ token, signedInAs }: { token: string; signedInAs: string }) {
  const [state, action, pending] = useActionState(acceptInviteAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="token" value={token} />
      <p className="text-sm">
        Signed in as <span className="font-medium">{signedInAs}</span>
      </p>
      <FormError message={state?.error} />
      <Button type="submit" size="lg" disabled={pending}>
        Accept invite
      </Button>
    </form>
  );
}
