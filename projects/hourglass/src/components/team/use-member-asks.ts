"use client";

import { unstable_rethrow } from "next/navigation";
import { useRef, useState } from "react";
import { changeMemberRole, removeMemberAction, revokeInviteAction } from "@/app/(app)/actions";
import type { ConfirmRequest } from "@/components/ui/confirm-dialog";
import { ROLE_LABEL, type InviteRow, type MemberRow, type Role } from "./types";

const UNREACHED = "That did not work. Check your connection and try again.";

/** Runs a change and says what came of it: the refusal to show in the dialog, or null after the message is out. */
async function attempt(change: () => Promise<{ error?: string } | undefined | void>, done: () => void): Promise<string | null> {
  try {
    const r = await change();
    if (r?.error) return r.error;
    done();
    return null;
  } catch (e) {
    unstable_rethrow(e);
    return UNREACHED;
  }
}

function formOf(fields: Record<string, string>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

function roleQuestion(member: MemberRow, role: Role): Pick<ConfirmRequest, "title" | "description" | "confirmLabel"> {
  if (member.isYou && role === "member") {
    return { title: "Step down to member?", description: "You'll no longer be able to manage the team. The owner or an admin can make you an admin again.", confirmLabel: "Step down" };
  }
  return role === "admin"
    ? { title: `Make ${member.name} an admin?`, description: "Admins manage clients, projects, tags and the team.", confirmLabel: "Make admin" }
    : { title: `Make ${member.name} a member?`, description: "Members track time. They will no longer manage clients, projects, tags or the team.", confirmLabel: "Make member" };
}

/**
 * Every change to a person or an invite is asked first, so none happens by accident. The one dialog lives above the
 * rows, so a row that leaves the list does not take its dialog with it.
 */
export function useMemberAsks(workspaceName: string, say: (message: string) => void) {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  /** Where focus goes when the dialog closes. */
  const returnFocus = useRef<HTMLElement | null>(null);
  const ask = (next: ConfirmRequest, focus: HTMLElement | null) => {
    returnFocus.current = focus;
    setRequest(next);
  };

  return {
    request,
    returnFocus,
    close: () => setRequest(null),
    role(member: MemberRow, role: Role, focus: HTMLElement | null) {
      ask(
        {
          ...roleQuestion(member, role),
          tone: "default",
          run: () => attempt(() => changeMemberRole(undefined, formOf({ userId: member.userId, role })), () => say(`${member.name} is now ${role === "admin" ? "an" : "a"} ${ROLE_LABEL[role].toLowerCase()}.`)),
        },
        focus,
      );
    },
    remove(member: MemberRow, after: HTMLElement | null) {
      ask(
        {
          title: member.isYou ? `Leave ${workspaceName}?` : `Remove ${member.name}?`,
          description: member.isYou ? "You'll lose access to its time entries and reports until someone invites you again." : `They will lose access to ${workspaceName}. You can invite them again later.`,
          confirmLabel: member.isYou ? "Leave workspace" : "Remove member",
          run: () =>
            attempt(
              () => removeMemberAction(undefined, formOf({ userId: member.userId })),
              () => {
                returnFocus.current = after;
                say(`Removed ${member.name}.`);
              },
            ),
        },
        null,
      );
    },
    revoke(invite: InviteRow, after: HTMLElement | null) {
      ask(
        {
          title: `Revoke the invite for ${invite.email}?`,
          description: "The link stops working. You can invite this address again.",
          confirmLabel: "Revoke invite",
          run: () =>
            attempt(
              () => revokeInviteAction(formOf({ inviteId: invite.id })),
              () => {
                returnFocus.current = after;
                say(`Revoked the invite for ${invite.email}.`);
              },
            ),
        },
        null,
      );
    },
  };
}

export type MemberAsks = ReturnType<typeof useMemberAsks>;
