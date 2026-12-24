"use client";

import { UserMinus } from "lucide-react";
import { useState } from "react";
import { changeMemberRole, removeMemberAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import type { Notify } from "./team-view";

type MemberAct = (form: FormData) => Promise<{ error?: string } | undefined>;

/** A confirm request whose action runs against this member: it gets a form with `userId` set. */
function confirmFor(userId: string, request: Omit<ConfirmRequest, "run">, act: MemberAct, done?: () => void): ConfirmRequest {
  return {
    ...request,
    run: async () => {
      const form = new FormData();
      form.set("userId", userId);
      const refusal = (await act(form))?.error ?? null;
      if (!refusal) done?.();
      return refusal;
    },
  };
}

type RemoveProps = { userId: string; name: string; workspaceName: string; notify: Notify; returnFocus: React.RefObject<HTMLElement | null> };

export function RemoveMember({ userId, name, workspaceName, notify, returnFocus }: RemoveProps) {
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  const [removed, setRemoved] = useState(false);
  const ask = () =>
    setAsking(
      confirmFor(
        userId,
        { title: `Remove ${name}?`, description: `They will lose access to ${workspaceName}. You can invite them again later.`, confirmLabel: "Remove member" },
        (form) => removeMemberAction(undefined, form),
        () => {
          setRemoved(true);
          notify({ kind: "info", text: `Removed ${name}.` });
        },
      ),
    );
  return (
    <>
      <Button type="button" variant="destructive" size="icon" aria-label={`Remove ${name}`} onClick={ask}>
        <UserMinus />
      </Button>
      <ConfirmDialog request={asking} onClose={() => setAsking(null)} returnFocus={removed ? returnFocus : undefined} />
    </>
  );
}

/** What an admin can do to their own membership. Both lead away from managing, so both ask first. */
export function SelfActions({ userId, workspaceName, notify }: { userId: string; workspaceName: string; notify: Notify }) {
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  const stepDown: MemberAct = (form) => {
    form.set("role", "member");
    return changeMemberRole(undefined, form);
  };
  const askStepDown = () =>
    setAsking(
      confirmFor(
        userId,
        {
          title: "Step down to member?",
          description: "You'll no longer be able to manage the team. The owner or an admin can make you an admin again.",
          confirmLabel: "Step down",
        },
        stepDown,
        () => notify({ kind: "info", text: "You are now a member of this workspace." }),
      ),
    );
  const askLeave = () =>
    setAsking(
      confirmFor(
        userId,
        { title: `Leave ${workspaceName}?`, description: "You'll lose access to its time entries and reports until someone invites you again.", confirmLabel: "Leave workspace" },
        (form) => removeMemberAction(undefined, form),
      ),
    );
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      <Button type="button" variant="outline" size="sm" onClick={askStepDown}>
        Step down to member
      </Button>
      <Button type="button" variant="destructive" size="sm" onClick={askLeave}>
        Leave workspace
      </Button>
      <ConfirmDialog request={asking} onClose={() => setAsking(null)} />
    </div>
  );
}
