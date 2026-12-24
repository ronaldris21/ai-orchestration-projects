"use client";

import { useState } from "react";
import { revokeInviteAction } from "@/app/(app)/actions";
import { CatalogCard } from "@/components/catalog/catalog-card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { safely, UNREACHABLE } from "@/components/catalog/safe-action";
import { CopyLinkButton } from "./copy-link-button";
import { ROLE_LABEL, type WorkspaceRole } from "./roles";
import type { Notify } from "./team-view";

export type InviteRow = { id: string; email: string; role: WorkspaceRole; token: string; expires: string };

type Props = { invites: InviteRow[]; total: string; notify: Notify; focusAfterRevoke: React.RefObject<HTMLElement | null> };

async function revoke(inviteId: string): Promise<string | null> {
  const form = new FormData();
  form.set("inviteId", inviteId);
  const result = await safely(async () => {
    const r = await revokeInviteAction(form);
    return r?.error ? { ok: false as const, message: r.error } : { ok: true as const };
  });
  return result.ok ? null : (result.message ?? UNREACHABLE);
}

/** Pending invites: who, as what, until when, with a link to copy. The link itself is shown only if copying fails. */
export function PendingInvites({ invites, total, notify, focusAfterRevoke }: Props) {
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  const [revoked, setRevoked] = useState(false);

  const ask = (invite: InviteRow) =>
    setAsking({
      title: `Revoke the invite for ${invite.email}?`,
      description: "Their link stops working. You can invite them again.",
      confirmLabel: "Revoke invite",
      run: async () => {
        const refusal = await revoke(invite.id);
        if (refusal) return refusal;
        setRevoked(true);
        notify({ kind: "info", text: `Revoked the invite for ${invite.email}.` });
        return null;
      },
    });

  return (
    <section aria-labelledby="invites-heading" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="invites-heading" className="text-base font-semibold">
          Pending invites
        </h2>
        <span className="text-sm text-muted-foreground">{total}</span>
      </div>
      <CatalogCard>
        <Table className="table-fixed" aria-labelledby="invites-heading">
          <TableHeader>
            <TableRow>
              <TableHead className="px-4">Email</TableHead>
              <TableHead className="hidden w-24 px-4 @[640px]:table-cell">Role</TableHead>
              <TableHead className="hidden w-40 px-4 @[640px]:table-cell">Expires</TableHead>
              <TableHead className="w-48 px-2">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {invites.map((i) => (
              <Invite key={i.id} invite={i} onRevoke={() => ask(i)} />
            ))}
          </TableBody>
        </Table>
      </CatalogCard>
      <ConfirmDialog request={asking} onClose={() => setAsking(null)} returnFocus={revoked ? focusAfterRevoke : undefined} />
    </section>
  );
}

function Invite({ invite, onRevoke }: { invite: InviteRow; onRevoke: () => void }) {
  const [showLink, setShowLink] = useState(false);
  return (
    <TableRow data-testid="invite-row" data-item-id={invite.id}>
      <TableCell className="px-4 py-1.5">
        <span className="block truncate font-medium" title={invite.email}>
          {invite.email}
        </span>
        <span className="block truncate text-xs text-muted-foreground @[640px]:hidden">
          {ROLE_LABEL[invite.role]} · expires {invite.expires}
        </span>
        {showLink && <code className="block text-xs break-all whitespace-normal select-all">{`${window.location.origin}/invite/${invite.token}`}</code>}
      </TableCell>
      <TableCell className="hidden px-4 py-1.5 @[640px]:table-cell">{ROLE_LABEL[invite.role]}</TableCell>
      <TableCell className="hidden truncate px-4 py-1.5 text-muted-foreground @[640px]:table-cell">{invite.expires}</TableCell>
      <TableCell className="px-2 py-1.5">
        <div className="flex items-center justify-end gap-1">
          <CopyLinkButton token={invite.token} email={invite.email} onFail={() => setShowLink(true)} />
          <Button type="button" variant="destructive" size="sm" aria-label={`Revoke ${invite.email}`} onClick={onRevoke}>
            Revoke
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}
