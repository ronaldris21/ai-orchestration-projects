import type { Metadata } from "next";
import { getContext } from "@/server/context";
import { getTeam } from "@/server/team";
import { canManageTeam } from "@/server/roles";
import { InviteForm, MemberActions, RevokeInvite } from "./team-forms";

export const metadata: Metadata = { title: "Team" };

const roleLabel = { owner: "Owner", admin: "Admin", member: "Member" } as const;
const roleBadge = {
  owner: "bg-primary text-primary-foreground",
  admin: "bg-primary/15 text-primary",
  member: "bg-muted text-muted-foreground",
} as const;

export default async function TeamPage() {
  const ctx = await getContext();
  const manage = canManageTeam(ctx.role);
  const { members, invites } = await getTeam(ctx);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Team</h1>

      {manage && <InviteForm />}

      <section className="overflow-hidden rounded-lg border bg-background">
        <div className="border-b bg-muted/50 px-4 py-2 text-sm font-medium text-muted-foreground">Members</div>
        <div className="relative overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs tracking-wide text-muted-foreground uppercase">
              <tr className="border-b">
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Email</th>
                <th className="px-4 py-2 font-medium">Role</th>
                {manage && (
                  <th className="px-4 py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.userId} className="border-b last:border-0" data-testid="member-row">
                  <td className="px-4 py-3">
                    {m.name}
                    {m.userId === ctx.user.id && <span className="text-muted-foreground"> (you)</span>}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{m.email}</td>
                  <td className="px-4 py-3">
                    <span data-testid="role-badge" className={`rounded px-2 py-0.5 text-xs font-medium ${roleBadge[m.role]}`}>{roleLabel[m.role]}</span>
                  </td>
                  {manage && (
                    <td className="px-4 py-3 text-right">
                      {m.role !== "owner" && m.userId !== ctx.user.id && <MemberActions userId={m.userId} name={m.name} role={m.role} />}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {manage && invites.length > 0 && (
        <section className="overflow-hidden rounded-lg border bg-background">
          <div className="border-b bg-muted/50 px-4 py-2 text-sm font-medium text-muted-foreground">Pending invites</div>
          <ul>
            {invites.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 border-b px-4 py-3 text-sm last:border-0" data-testid="invite-row">
                <span className="font-medium">{i.email}</span>
                <span className={`rounded px-2 py-0.5 text-xs font-medium ${roleBadge[i.role]}`}>{roleLabel[i.role]}</span>
                <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-xs">/invite/{i.token}</code>
                <RevokeInvite inviteId={i.id} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
