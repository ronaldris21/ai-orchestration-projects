"use client";

import { Search } from "lucide-react";
import { useRef, useState } from "react";
import { EntryToasts, useEntryToasts } from "@/components/tracker/entry-toasts";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { MemberRow, type MemberView } from "./member-row";
import { PendingInvites, type InviteView } from "./pending-invites";

/** From this many members up the list gets a search field. */
const SEARCH_FROM = 10;

type Props = { workspaceName: string; manage: boolean; members: MemberView[]; invites: InviteView[] };

/** Asks before a change, and where focus goes afterwards. */
export type Ask = (request: ConfirmRequest, from: HTMLElement) => void;

/** The people and the pending invites, with the one dialog and the one message stack their actions share. */
export function TeamBoard({ workspaceName, manage, members, invites }: Props) {
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { toasts, push, dismiss } = useEntryToasts();
  const q = query.trim().toLocaleLowerCase();
  const shown = q ? members.filter((m) => `${m.name}\n${m.email}`.toLocaleLowerCase().includes(q)) : members;

  const ask: Ask = (request, from) => {
    returnTo.current = from;
    setAsking(request);
  };
  /** Says what happened. A change that takes the row away sends focus to the list's heading. */
  const done = (text: string, rowGone = false) => {
    if (rowGone) returnTo.current = heading.current;
    push({ kind: "info", text });
  };

  return (
    <>
      <section aria-labelledby="members-heading" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="members-heading" ref={heading} tabIndex={-1} className="rounded-sm text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Members
          </h2>
          {members.length >= SEARCH_FROM && (
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input type="search" aria-label="Search members" placeholder="Search by name or email" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
            </div>
          )}
        </div>
        <div data-ux="data" className="@container overflow-hidden rounded-lg border bg-card shadow-xs">
          {shown.length === 0 ? (
            <EmptyState title={`No members match "${query.trim()}"`} description="Try part of a name or an email address." />
          ) : (
            <ul className="divide-y">
              {shown.map((member) => (
                <MemberRow key={member.userId} member={member} manage={manage} workspaceName={workspaceName} ask={ask} done={done} />
              ))}
            </ul>
          )}
        </div>
        {manage && members.length === 1 && <p className="text-sm text-muted-foreground">It&apos;s only you so far. Invite a teammate above.</p>}
      </section>
      {invites.length > 0 && <PendingInvites invites={invites} ask={ask} done={done} />}
      <ConfirmDialog request={asking} onClose={() => setAsking(null)} returnFocus={returnTo} />
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
