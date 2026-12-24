"use client";

import { ChevronDown, Search } from "lucide-react";
import { useRef, useState } from "react";
import { changeMemberRole, removeMemberAction, revokeInviteAction, type ActionState } from "@/app/(app)/actions";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { EntryToasts, useEntryToasts } from "@/components/tracker/entry-toasts";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { initials } from "@/lib/initials";
import { cn } from "@/lib/utils";
import { CopyLinkButton } from "./copy-link-button";
import { InviteForm, useOrigin } from "./invite-form";

/** From this many members the list gets a search box. */
const SEARCH_FROM = 10;

type Role = "owner" | "admin" | "member";

export type TeamMember = {
  userId: string;
  name: string;
  email: string;
  role: Role;
  self: boolean;
  canChangeRole: boolean;
  canRemove: boolean;
  /** Why there is no control here, for a viewer who manages the team. */
  reason: string | null;
};

export type TeamInvite = { id: string; email: string; role: Role; token: string; expires: string };

type Props = { members: TeamMember[]; invites: TeamInvite[]; canManage: boolean; adminNote: string | null; workspaceName: string };

const ROLE_LABEL: Record<Role, string> = { owner: "Owner", admin: "Admin", member: "Member" };
const ROLE_BADGE = { owner: "primary", admin: "accent", member: "neutral" } as const;
const ROLE_MEANS = {
  admin: "Admins can invite and remove people and manage clients, projects and tags.",
  member: "Members track their own time and can't manage the workspace.",
};

const MEMBER_GRID = "grid-cols-[2rem_minmax(0,1fr)_auto] @[640px]:grid-cols-[2rem_minmax(0,1fr)_8rem_17rem]";

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function withFields(fields: Record<string, string>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

type Ask = (request: ConfirmRequest) => void;

/** The Team page: the people, one compact invite row above them and the pending invites below. */
export function TeamView({ members, invites, canManage, adminNote, workspaceName }: Props) {
  const { toasts, push, dismiss } = useEntryToasts();
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  const [query, setQuery] = useState("");
  const returnFocus = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const q = query.trim().toLocaleLowerCase();
  const shown = q ? members.filter((m) => `${m.name}\n${m.email}`.toLocaleLowerCase().includes(q)) : members;

  const ask: Ask = (request) => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setAsking(request);
  };

  /** A confirm request around a server action: its refusal stays in the dialog, its success is said in a toast. */
  function confirmed(request: Omit<ConfirmRequest, "run">, act: () => Promise<ActionState | void>, done: string, rowLeaves = false): ConfirmRequest {
    return {
      ...request,
      run: async () => {
        const result = await act();
        if (result?.error) return result.error;
        // What opened the dialog goes away with its row.
        if (rowLeaves) returnFocus.current = heading.current;
        push({ kind: "info", text: done });
        return null;
      },
    };
  }

  return (
    <PageContainer className="gap-4">
      <PageHeader title="Team" />
      <div data-ux="page-toolbar" className="flex flex-col gap-2">
        {canManage ? <InviteForm /> : <p className="text-sm text-muted-foreground">Only workspace owners and admins can invite or change members.</p>}
        {adminNote && <p className="text-sm text-muted-foreground">{adminNote}</p>}
      </div>

      <section aria-labelledby="members-heading" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 ref={heading} tabIndex={-1} id="members-heading" className="rounded-sm text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Members
          </h2>
          <span role="status" className="text-sm text-muted-foreground tabular-nums">
            {q ? `${shown.length} of ${count(members.length, "member")}` : count(members.length, "member")}
          </span>
          {members.length >= SEARCH_FROM && (
            <div className="relative ml-auto w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input type="search" aria-label="Search members" placeholder="Search by name or email" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
            </div>
          )}
        </div>
        {shown.length === 0 ? (
          <EmptyState
            bordered
            title={`No members match "${query.trim()}"`}
            description="Try part of a name or an email address."
            action={
              <Button variant="ghost" onClick={() => setQuery("")}>
                Clear search
              </Button>
            }
          />
        ) : (
          <div data-ux="data" className="@container overflow-hidden rounded-lg border bg-card shadow-xs">
            <div aria-hidden className={cn("hidden h-10 items-center gap-x-3 border-b bg-muted/50 px-4 text-xs font-medium text-muted-foreground @[640px]:grid", MEMBER_GRID)}>
              <span />
              <span>Name</span>
              <span>Role</span>
              <span />
            </div>
            <ul className="divide-y">
              {shown.map((m) => (
                <MemberRow key={m.userId} member={m} workspaceName={workspaceName} ask={ask} confirmed={confirmed} />
              ))}
            </ul>
          </div>
        )}
      </section>

      {invites.length > 0 && <Invites invites={invites} ask={ask} confirmed={confirmed} fail={(text) => push({ kind: "error", text })} />}

      <ConfirmDialog request={asking} onClose={() => setAsking(null)} returnFocus={returnFocus} />
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </PageContainer>
  );
}

type Confirmed = (request: Omit<ConfirmRequest, "run">, act: () => Promise<ActionState | void>, done: string, rowLeaves?: boolean) => ConfirmRequest;

type RowProps = { member: TeamMember; workspaceName: string; ask: Ask; confirmed: Confirmed };

function MemberRow({ member: m, workspaceName, ask, confirmed }: RowProps) {
  return (
    <li data-testid="member-row" data-item-id={m.userId} className={cn("grid items-center gap-x-3 gap-y-2 px-4 py-2", MEMBER_GRID)}>
      <Avatar aria-hidden>
        <AvatarFallback className="text-xs font-medium">{initials(m.name)}</AvatarFallback>
      </Avatar>
      <span className="flex min-w-0 flex-col [overflow-wrap:anywhere]">
        <span className="text-sm font-medium">
          {m.name}
          {m.self && <span className="font-normal text-muted-foreground"> (you)</span>}
        </span>
        <span className="text-xs text-muted-foreground">{m.email}</span>
      </span>
      <RoleControl member={m} ask={ask} confirmed={confirmed} />
      <div className="col-span-2 col-start-2 flex flex-wrap items-center gap-2 empty:hidden @[640px]:col-span-1 @[640px]:col-start-4 @[640px]:justify-end @[640px]:empty:flex">
        {m.self ? (
          m.canRemove && <SelfActions member={m} workspaceName={workspaceName} ask={ask} confirmed={confirmed} />
        ) : (
          <>
            {m.reason && <span className="text-xs text-muted-foreground">{m.reason}</span>}
            {m.canRemove && (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                aria-label={`Remove ${m.name}`}
                onClick={() =>
                  ask(
                    confirmed(
                      { title: `Remove ${m.name}?`, description: `They will lose access to ${workspaceName}. You can invite them again later.`, confirmLabel: "Remove member" },
                      () => removeMemberAction(undefined, withFields({ userId: m.userId })),
                      `Removed ${m.name}.`,
                      true,
                    ),
                  )
                }
              >
                Remove
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  );
}

/** The one place a member's role shows. Where it can change, the same box is a select that asks before it does. */
function RoleControl({ member: m, ask, confirmed }: Pick<RowProps, "member" | "ask" | "confirmed">) {
  if (!m.canChangeRole || m.self) {
    return (
      <Badge variant={ROLE_BADGE[m.role]} data-testid="role-badge" className="justify-self-start">
        {ROLE_LABEL[m.role]}
      </Badge>
    );
  }
  function change(role: "admin" | "member") {
    ask(
      confirmed(
        { title: `Make ${m.name} ${role === "admin" ? "an admin" : "a member"}?`, description: ROLE_MEANS[role], confirmLabel: "Change role", tone: "default" },
        () => changeMemberRole(undefined, withFields({ userId: m.userId, role })),
        `${m.name} is now ${role === "admin" ? "an admin" : "a member"}.`,
      ),
    );
  }
  return (
    <span className="relative inline-flex justify-self-start">
      {/* Controlled by the saved role, so a cancelled or refused choice falls back by itself. */}
      <select
        aria-label={`Role for ${m.name}`}
        value={m.role}
        onChange={(e) => change(e.target.value as "admin" | "member")}
        className="peer absolute inset-0 w-full cursor-pointer opacity-0"
      >
        <option value="member">Member</option>
        <option value="admin">Admin</option>
      </select>
      <span aria-hidden className="pointer-events-none inline-flex h-8 w-28 items-center justify-between gap-2 rounded-md border border-input bg-card px-2 text-sm peer-hover:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
        <span data-testid="role-badge">{ROLE_LABEL[m.role]}</span>
        <ChevronDown className="size-4 text-muted-foreground" />
      </span>
    </span>
  );
}

function SelfActions({ member: m, workspaceName, ask, confirmed }: RowProps) {
  return (
    <>
      {m.role === "admin" && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            ask(
              confirmed(
                {
                  title: "Step down to member?",
                  description: "You'll no longer be able to manage the team. The owner or an admin can make you an admin again.",
                  confirmLabel: "Step down",
                },
                () => changeMemberRole(undefined, withFields({ userId: m.userId, role: "member" })),
                "You're now a member.",
                true,
              ),
            )
          }
        >
          Step down to member
        </Button>
      )}
      <Button
        type="button"
        variant="destructive"
        size="sm"
        onClick={() =>
          ask(
            confirmed(
              { title: `Leave ${workspaceName}?`, description: "You'll lose access to its time entries and reports until someone invites you again.", confirmLabel: "Leave workspace" },
              () => removeMemberAction(undefined, withFields({ userId: m.userId })),
              `You left ${workspaceName}.`,
              true,
            ),
          )
        }
      >
        Leave workspace
      </Button>
    </>
  );
}

function Invites({ invites, ask, confirmed, fail }: { invites: TeamInvite[]; ask: Ask; confirmed: Confirmed; fail: (text: string) => void }) {
  const origin = useOrigin();
  return (
    <section aria-labelledby="invites-heading" className="flex flex-col gap-2">
      <div className="flex items-center gap-4">
        <h2 id="invites-heading" className="text-base font-semibold">
          Pending invites
        </h2>
        <span className="text-sm text-muted-foreground tabular-nums">{count(invites.length, "invite")}</span>
      </div>
      <div className="@container overflow-hidden rounded-lg border bg-card shadow-xs">
        <ul className="divide-y">
          {invites.map((i) => (
            <InviteRow key={i.id} invite={i} link={`${origin}/invite/${i.token}`} ask={ask} confirmed={confirmed} fail={fail} />
          ))}
        </ul>
      </div>
    </section>
  );
}

function InviteRow({ invite: i, link, ask, confirmed, fail }: { invite: TeamInvite; link: string; ask: Ask; confirmed: Confirmed; fail: (text: string) => void }) {
  // Shown only where the clipboard refused, so the link can still be taken by hand.
  const [revealed, setRevealed] = useState(false);
  return (
    <li data-testid="invite-row" data-item-id={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-sm">
      <span className="flex min-w-0 flex-[1_1_12rem] flex-col [overflow-wrap:anywhere]">
        <span className="font-medium">{i.email}</span>
        <span className="text-xs text-muted-foreground">Expires {i.expires}</span>
      </span>
      <Badge variant={ROLE_BADGE[i.role]}>{ROLE_LABEL[i.role]}</Badge>
      <span className="ml-auto flex items-center gap-2">
        <CopyLinkButton
          link={link}
          label={`Copy link for ${i.email}`}
          onFail={() => {
            setRevealed(true);
            fail("Couldn't copy the link. Select it in the row and copy it.");
          }}
        />
        <Button
          type="button"
          variant="destructive"
          size="sm"
          aria-label={`Revoke invite for ${i.email}`}
          onClick={() =>
            ask(
              confirmed(
                { title: `Revoke the invite for ${i.email}?`, description: "The link stops working. You can invite this address again.", confirmLabel: "Revoke invite" },
                () => revokeInviteAction(withFields({ inviteId: i.id })),
                `Revoked the invite for ${i.email}.`,
                true,
              ),
            )
          }
        >
          Revoke
        </Button>
      </span>
      {revealed && <code className="w-full rounded-md bg-muted px-2 py-1 text-xs break-all select-all">{link}</code>}
    </li>
  );
}
