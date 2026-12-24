import type { Metadata } from "next";
import { BAR_FRAME, PageBar, PageContainer } from "@/components/layout/page";
import { createFormatter, displayPrefs } from "@/lib/format";
import { localDate } from "@/lib/time";
import { getContext } from "@/server/context";
import { canManageTeam, MEMBER_CHANGE_MESSAGES, memberActionsFor } from "@/server/roles";
import { getTeam } from "@/server/team";
import { TeamBoard } from "./team-board";
import { InviteForm } from "./team-forms";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage() {
  const ctx = await getContext();
  const manage = canManageTeam(ctx.role);
  const { members, invites } = await getTeam(ctx);
  const fmt = createFormatter(displayPrefs(ctx.user));

  return (
    <PageContainer className={BAR_FRAME}>
      <PageBar title="Team">
        <p className="text-sm text-muted-foreground tabular-nums">
          {members.length} {members.length === 1 ? "member" : "members"}
        </p>
      </PageBar>
      {!manage && <p className="text-sm text-muted-foreground">Only workspace owners and admins can invite or change members.</p>}
      {ctx.role === "admin" && <p className="text-sm text-muted-foreground">{MEMBER_CHANGE_MESSAGES.admin_peer}</p>}
      {manage && <InviteForm />}
      <TeamBoard
        workspaceName={ctx.workspace.name}
        manage={manage}
        members={members.map((m) => ({ ...m, you: m.userId === ctx.user.id, can: memberActionsFor({ id: ctx.user.id, role: ctx.role }, m) }))}
        invites={manage ? invites.map((i) => ({ id: i.id, email: i.email, role: i.role, token: i.token, expires: fmt.date(localDate(i.expiresAt, fmt.timeZone), { year: true }) })) : []}
      />
    </PageContainer>
  );
}
