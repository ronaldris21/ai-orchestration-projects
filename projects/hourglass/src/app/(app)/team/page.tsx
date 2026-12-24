import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { getContext } from "@/server/context";
import { canManageTeam, MEMBER_CHANGE_MESSAGES, memberActionsFor } from "@/server/roles";
import { getTeam } from "@/server/team";
import { InviteForm, KeepInvite, MemberActions, RevokeInvite } from "./team-forms";

export const metadata: Metadata = { title: "Team" };

const roleLabel = { owner: "Owner", admin: "Admin", member: "Member" } as const;
const roleBadge = { owner: "primary", admin: "accent", member: "neutral" } as const;

const MEMBER_GRID = "grid-cols-[minmax(0,1fr)_auto] @[880px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1.6fr)_6rem_18rem]";

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function ListSection({ id, title, total, children }: { id: string; title: string; total: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        <span className="text-sm text-muted-foreground">{total}</span>
      </div>
      <div className="@container overflow-hidden rounded-lg border bg-card shadow-xs">{children}</div>
    </section>
  );
}

/** The mark on an invite whose sender may no longer invite, with the way to keep it. It takes the row's last line. */
function NotValid({ inviteId, senderName }: { inviteId: string; senderName: string | null }) {
  return (
    <div className="order-last flex w-full flex-wrap items-center gap-x-3 gap-y-2">
      <p className="text-xs text-destructive">Not valid. {senderName === null ? "We don’t know who sent it." : `Sent by ${senderName}, who can no longer invite people.`}</p>
      <KeepInvite inviteId={inviteId} />
    </div>
  );
}

export default async function TeamPage() {
  const ctx = await getContext();
  const manage = canManageTeam(ctx.role);
  const { members, invites } = await getTeam(ctx);

  return (
    <PageContainer>
      <PageHeader title="Team" />
      {!manage && <p className="-mt-3 text-sm text-muted-foreground">Only workspace owners and admins can invite or change members.</p>}
      {ctx.role === "admin" && <p className="-mt-3 text-sm text-muted-foreground">{MEMBER_CHANGE_MESSAGES.admin_peer}</p>}
      {manage && <InviteForm />}

      <ListSection id="members-heading" title="Members" total={count(members.length, "member")}>
        <div aria-hidden className={`hidden gap-x-4 border-b bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground @[880px]:grid ${MEMBER_GRID}`}>
          <span>Name</span>
          <span>Email</span>
          <span>Role</span>
          <span />
        </div>
        <ul className="divide-y">
          {members.map((m) => {
            const can = memberActionsFor({ id: ctx.user.id, role: ctx.role }, m);
            return (
            <li key={m.userId} data-testid="member-row" className={`grid items-center gap-x-4 gap-y-1 px-4 py-3 text-sm ${MEMBER_GRID}`}>
              <span className="min-w-0 truncate font-medium" title={m.name}>
                {m.name}
                {m.userId === ctx.user.id && <span className="font-normal text-muted-foreground"> (you)</span>}
              </span>
              <span className="col-span-2 row-start-2 min-w-0 truncate text-muted-foreground @[880px]:col-span-1 @[880px]:col-start-2 @[880px]:row-start-1" title={m.email}>
                {m.email}
              </span>
              <Badge variant={roleBadge[m.role]} data-testid="role-badge" className="col-start-2 row-start-1 justify-self-start @[880px]:col-start-3">
                {roleLabel[m.role]}
              </Badge>
              {(can.changeRole || can.remove) && m.role !== "owner" && (
                <div className="col-span-2 row-start-3 pt-1 @[880px]:col-span-1 @[880px]:col-start-4 @[880px]:row-start-1 @[880px]:pt-0">
                  <MemberActions
                    userId={m.userId}
                    name={m.name}
                    role={m.role}
                    self={can.self}
                    workspaceName={ctx.workspace.name}
                    sentInvites={invites.filter((i) => i.valid && i.senderId === m.userId).length}
                  />
                </div>
              )}
            </li>
            );
          })}
        </ul>
      </ListSection>

      {manage && invites.length > 0 && (
        <ListSection id="invites-heading" title="Pending invites" total={count(invites.length, "invite")}>
          <ul className="divide-y">
            {invites.map((i) => (
              <li key={i.id} data-testid="invite-row" className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium @[640px]:w-56 @[640px]:flex-none" title={i.email}>
                  {i.email}
                </span>
                <Badge variant={roleBadge[i.role]}>{roleLabel[i.role]}</Badge>
                <code
                  className="order-last w-full truncate rounded-md bg-muted px-2 py-1 text-xs select-all @[640px]:order-none @[640px]:w-auto @[640px]:min-w-0 @[640px]:flex-1"
                  title={`/invite/${i.token}`}
                >
                  /invite/{i.token}
                </code>
                <RevokeInvite inviteId={i.id} />
                {!i.valid && <NotValid inviteId={i.id} senderName={i.senderName} />}
              </li>
            ))}
          </ul>
        </ListSection>
      )}
    </PageContainer>
  );
}
