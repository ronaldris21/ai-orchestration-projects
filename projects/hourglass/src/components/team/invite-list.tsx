"use client";

import { MoreVertical } from "lucide-react";
import { keepInviteAction } from "@/app/(app)/actions";
import { useRowAction } from "@/components/catalog/use-catalog-row";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { useFormat } from "@/lib/format/provider";
import { localDate } from "@/lib/time";
import { cn, QUIET_DANGER } from "@/lib/utils";
import { CopyLink } from "./copy-link";
import { NoMatch } from "./no-match";
import { ROLE_LABEL, type InviteRow } from "./types";
import type { MemberAsks } from "./use-member-asks";

// Narrow: the email and the revoke menu on one line; the role, the expiry and Copy link on the next. From 820px the
// role and Revoke take the widths of the members' role and Remove columns, so each lines up with the list above.
const ROW =
  "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1.5 gap-y-1 px-3 py-2 text-sm [grid-template-areas:'email_email_revoke'_'role_expiry_copy'] @[640px]:px-4 @[820px]:grid-cols-[minmax(0,1fr)_auto_auto_9rem_8rem] @[820px]:gap-x-4 @[820px]:[grid-template-areas:'email_expiry_copy_role_revoke']";
const META = "text-xs text-muted-foreground @[640px]:text-sm";

/** The Copy button of the row beside this one, else the list's heading: somewhere visible once this row is gone. */
function neighborOf(inviteId: string): HTMLElement | null {
  const row = document.querySelector(`[data-item-id="${inviteId}"]`);
  const beside = row?.nextElementSibling ?? row?.previousElementSibling;
  return beside?.querySelector<HTMLElement>("button") ?? document.getElementById("invites-heading");
}

function Revoke({ invite, asks }: { invite: InviteRow; asks: MemberAsks }) {
  const revoke = () => asks.revoke(invite, neighborOf(invite.id));
  return (
    <div className="justify-self-end [grid-area:revoke]">
      <Button type="button" variant="ghost" size="sm" aria-label={`Revoke the invite for ${invite.email}`} onClick={revoke} className={cn(QUIET_DANGER, "hidden @[640px]:inline-flex")}>
        Revoke
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`More actions for ${invite.email}`} className="text-muted-foreground hover:text-foreground aria-expanded:text-foreground @[640px]:hidden" />}>
          <MoreVertical aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem variant="destructive" onClick={revoke}>
            Revoke invite
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** The mark on an invite whose sender may no longer invite, with the way to keep it. */
function NotValid({ invite }: { invite: InviteRow }) {
  const { error, pending, run } = useRowAction();
  const keep = (button: HTMLElement) => {
    const row = button.closest("li");
    run(
      { tried: `keep the invite for ${invite.email}`, done: `the invite for ${invite.email} was kept` },
      async () => {
        const form = new FormData();
        form.set("inviteId", invite.id);
        const r = await keepInviteAction(undefined, form);
        return r?.error ? { ok: false, message: r.error } : { ok: true };
      },
      // This button leaves the row, so focus moves to the row's Copy button.
      () => row?.querySelector("button")?.focus(),
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 pb-2 @[640px]:px-4">
      <p className="text-xs text-destructive">Not valid. {invite.senderName === null ? "We don’t know who sent it." : `Sent by ${invite.senderName}, who can no longer invite people.`}</p>
      <Button type="button" variant="outline" size="sm" pending={pending} onClick={(e) => keep(e.currentTarget)}>
        Keep invite
      </Button>
      {error && (
        <p role="alert" className="basis-full text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function Row({ invite, asks, say }: { invite: InviteRow; asks: MemberAsks; say: (message: string) => void }) {
  const fmt = useFormat();
  return (
    <li data-testid="invite-row" data-item-id={invite.id} className="text-sm">
      <div className={ROW}>
        <span className="min-w-0 font-medium wrap-anywhere [grid-area:email]">{invite.email}</span>
        <span className={cn(META, "[grid-area:role] after:content-['_·'] @[820px]:pl-2.5 @[820px]:after:content-none")}>{ROLE_LABEL[invite.role]}</span>
        <span className={cn(META, "min-w-0 [grid-area:expiry]")}>Expires {fmt.date(localDate(new Date(invite.expiresAt), fmt.timeZone), { weekday: true })}</span>
        <div className="flex flex-wrap justify-end gap-2 [grid-area:copy]">
          <CopyLink token={invite.token} email={invite.email} onCopied={say} />
        </div>
        <Revoke invite={invite} asks={asks} />
      </div>
      {!invite.valid && <NotValid invite={invite} />}
    </li>
  );
}

type Props = {
  invites: readonly InviteRow[];
  total: number;
  query: string;
  onClear: () => void;
  asks: MemberAsks;
  say: (message: string) => void;
};

function Rows({ invites, total, query, onClear, asks, say }: Props) {
  if (total === 0) return <EmptyState title="No pending invites" description="An invite waits here until it is accepted. Its link works for 7 days." />;
  if (invites.length === 0) return <NoMatch noun="pending invites" query={query} onClear={onClear} />;
  return (
    <ul className="divide-y">
      {invites.map((invite) => (
        <Row key={invite.id} invite={invite} asks={asks} say={say} />
      ))}
    </ul>
  );
}

export function InviteList(props: Props) {
  const { invites, total } = props;
  const noun = total === 1 ? "invite" : "invites";
  return (
    <section aria-labelledby="invites-heading" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="invites-heading" tabIndex={-1} className="rounded-sm text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
          Pending invites
        </h2>
        <span aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
          {invites.length === total ? `${total} ${noun}` : `${invites.length} of ${total} ${noun}`}
        </span>
      </div>
      <div className="@container overflow-hidden rounded-lg border bg-card shadow-xs">
        <Rows {...props} />
      </div>
    </section>
  );
}
