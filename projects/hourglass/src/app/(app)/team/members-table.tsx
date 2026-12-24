"use client";

import { CatalogCard } from "@/components/catalog/catalog-card";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { initials } from "@/lib/initials";
import { RemoveMember, SelfActions } from "./member-actions";
import { RoleMenu } from "./role-menu";
import { ROLE_BADGE, ROLE_LABEL, type WorkspaceRole } from "./roles";
import type { Notify } from "./team-view";

export type MemberRow = {
  userId: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  you: boolean;
  can: { changeRole: boolean; remove: boolean; self: boolean };
};

type Shared = { workspaceName: string; notify: Notify; focusAfterRemove: React.RefObject<HTMLElement | null> };
type Props = Shared & { members: MemberRow[]; query: string; onClearQuery: () => void };

export function MembersTable({ members, query, onClearQuery, ...shared }: Props) {
  if (members.length === 0) {
    return (
      <EmptyState
        bordered
        data-testid="members-empty"
        title={`No members match "${query.trim()}"`}
        description="Try part of a name or an email address."
        action={
          <Button variant="ghost" onClick={onClearQuery}>
            Clear search
          </Button>
        }
      />
    );
  }
  return (
    <CatalogCard data-ux="data">
      <Table className="table-fixed" aria-label="Members">
        <TableHeader>
          <TableRow>
            <TableHead className="px-4">Name</TableHead>
            <TableHead className="hidden w-[36%] px-4 @[640px]:table-cell">Email</TableHead>
            <TableHead className="w-28 px-2">Role</TableHead>
            <TableHead className="w-14 px-2">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((m) => (
            <Member key={m.userId} member={m} {...shared} />
          ))}
        </TableBody>
      </Table>
    </CatalogCard>
  );
}

function Member({ member, workspaceName, notify, focusAfterRemove }: Shared & { member: MemberRow }) {
  const { userId, name, email, role, you, can } = member;
  const manageable = role !== "owner" && !can.self;
  return (
    <TableRow data-testid="member-row" data-item-id={userId}>
      <TableCell className="px-4 py-1.5">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar size="sm" aria-hidden>
            <AvatarFallback>{initials(name)}</AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-center gap-2 font-medium">
              <span className="line-clamp-2 break-words whitespace-normal sm:block sm:truncate" title={name}>
                {name}
              </span>
              {you && <Badge>You</Badge>}
            </span>
            <span className="truncate text-xs text-muted-foreground @[640px]:hidden" title={email}>
              {email}
            </span>
          </div>
        </div>
        {can.self && role === "admin" && <SelfActions userId={userId} workspaceName={workspaceName} notify={notify} />}
      </TableCell>
      <TableCell className="hidden truncate px-4 py-1.5 text-muted-foreground @[640px]:table-cell" title={email}>
        {email}
      </TableCell>
      <TableCell className="px-2 py-1.5">
        {manageable && can.changeRole ? (
          <RoleMenu userId={userId} name={name} role={role as "admin" | "member"} notify={notify} />
        ) : (
          <Badge variant={ROLE_BADGE[role]} data-testid="role-badge">
            {ROLE_LABEL[role]}
          </Badge>
        )}
      </TableCell>
      <TableCell className="px-2 py-1.5 text-right">
        {manageable && can.remove && <RemoveMember userId={userId} name={name} workspaceName={workspaceName} notify={notify} returnFocus={focusAfterRemove} />}
      </TableCell>
    </TableRow>
  );
}
