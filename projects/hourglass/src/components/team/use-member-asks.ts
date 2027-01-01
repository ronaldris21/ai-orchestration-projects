"use client";

import { useRef, useState } from "react";
import { changeMemberRole, removeMemberAction, revokeInviteAction, type ActionState } from "@/app/(app)/actions";
import type { ConfirmRequest } from "@/components/ui/confirm-dialog";
import { attempt, type ActionWords } from "@/lib/action-failure";
import { movingWorkspace } from "@/lib/shown-workspace";
import { invitesThatStop } from "@/lib/team-list";
import { ROLE_LABEL, type InviteRow, type MemberRow, type Role } from "./types";

/** Runs a change and says what came of it: the refusal to show in the dialog, or null after the message is out. */
function answer(change: () => Promise<ActionState>, words: ActionWords, done: () => void): Promise<string | null> {
  return attempt(
    async () => {
      const r = await change();
      if (r?.error) return r.error;
      done();
      return null;
    },
    words,
    (text): string | null => text,
  );
}

function formOf(fields: Record<string, string>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

function roleQuestion(member: MemberRow, role: Role): Pick<ConfirmRequest, "title" | "description" | "confirmLabel"> {
  if (role === "admin") return { title: `Make ${member.name} an admin?`, description: "Admins manage clients, projects, tags and the team.", confirmLabel: "Make admin" };
  if (member.isYou) {
    return {
      title: "Step down to member?",
      description: `You'll no longer be able to manage the team. The owner or an admin can make you an admin again.${invitesThatStop(member.sentInvites, "you")}`,
      confirmLabel: "Step down",
    };
  }
  return {
    title: `Make ${member.name} a member?`,
    description: `Members track time. They will no longer manage clients, projects, tags or the team.${invitesThatStop(member.sentInvites, "they")}`,
    confirmLabel: "Make member",
  };
}

function removalQuestion(member: MemberRow, workspaceName: string): Pick<ConfirmRequest, "title" | "description" | "confirmLabel"> {
  if (member.isYou) {
    return {
      title: `Leave ${workspaceName}?`,
      description: `You'll lose access to its time entries and reports until someone invites you again.${invitesThatStop(member.sentInvites, "you")}`,
      confirmLabel: "Leave workspace",
    };
  }
  return { title: `Remove ${member.name}?`, description: `They will lose access to ${workspaceName}. You can invite them again later.${invitesThatStop(member.sentInvites, "they")}`, confirmLabel: "Remove member" };
}

/**
 * A role change, a removal and a revoke are asked first, so none happens by accident; keeping an invite is not. The
 * one dialog lives above the rows, so a row that leaves the list does not take its dialog with it.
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
    say,
    close: () => setRequest(null),
    role(member: MemberRow, role: Role, focus: HTMLElement | null) {
      ask(
        {
          ...roleQuestion(member, role),
          tone: "default",
          run: () =>
            answer(
              () => changeMemberRole(undefined, formOf({ userId: member.userId, role })),
              { tried: `change the role of ${member.name}`, done: `the role of ${member.name} was changed` },
              () => {
                // Stepping down takes away the control that asked: the list's heading stays.
                if (member.isYou) returnFocus.current = document.getElementById("members-heading");
                say(`${member.name} is now ${role === "admin" ? "an" : "a"} ${ROLE_LABEL[role].toLowerCase()}.`);
              },
            ),
        },
        focus,
      );
    },
    remove(member: MemberRow, after: HTMLElement | null) {
      ask(
        {
          ...removalQuestion(member, workspaceName),
          run: () =>
            answer(
              () => {
                const remove = () => removeMemberAction(undefined, formOf({ userId: member.userId }));
                // Leaving takes this tab to another workspace.
                return member.isYou ? movingWorkspace(remove) : remove();
              },
              { tried: member.isYou ? "leave the workspace" : `remove ${member.name}`, done: member.isYou ? "you left the workspace" : `${member.name} was removed` },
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
            answer(
              async () => {
                const r = await revokeInviteAction(undefined, formOf({ inviteId: invite.id }));
                if (r?.joined) {
                  // The row is gone, and its neighbour may be too: joining spends all of the address's invites.
                  returnFocus.current = document.getElementById("invites-heading");
                  // Nothing is left to revoke, so the question takes back what it offered.
                  setRequest((asked) => asked && { ...asked, description: "", confirmLabel: null });
                }
                return r;
              },
              { tried: `revoke the invite for ${invite.email}`, done: `the invite for ${invite.email} was revoked` },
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
