"use client";

import { useRef, useState } from "react";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { EntryToasts, useEntryToasts, type EntryToast } from "@/components/tracker/entry-toasts";
import { PageToolbar } from "@/components/ui/page-toolbar";
import { SearchInput } from "@/components/ui/search-input";
import { InviteForm } from "./invite-form";
import { MembersTable, type MemberRow } from "./members-table";
import { PendingInvites, type InviteRow } from "./pending-invites";
import type { WorkspaceRole } from "./roles";

export type Notify = (toast: Omit<EntryToast, "key">) => void;

/** From this many members on, the list gets a search field. */
const SEARCH_FROM = 10;
const ADMIN_PEER_NOTE = "Only the owner can change or remove admins.";

type Props = { role: WorkspaceRole; manage: boolean; workspaceName: string; members: MemberRow[]; invites: InviteRow[] };

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** The list of people is the page: inviting and searching share one row above it, pending invites sit below. */
export function TeamView({ role, manage, workspaceName, members, invites }: Props) {
  const [query, setQuery] = useState("");
  const { toasts, push, dismiss } = useEntryToasts();
  const emailRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchable = members.length >= SEARCH_FROM;
  const needle = searchable ? query.trim().toLowerCase() : "";
  const shown = members.filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(needle));
  // Where focus goes after a row is gone: a control that stays.
  const fallback = searchable ? searchRef : emailRef;

  return (
    <PageContainer className="gap-4">
      <PageHeader title="Team" />
      <div className="flex flex-col gap-2">
        <PageToolbar className="items-start" figure={<span aria-live="polite" className="leading-9">{needle ? `${shown.length} of ${members.length} members` : count(members.length, "member")}</span>}>
          {manage && <InviteForm emailRef={emailRef} />}
          {searchable && (
            <SearchInput
              ref={searchRef}
              aria-label="Search members"
              placeholder="Search by name or email"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              wrapperClassName="w-full sm:w-60"
            />
          )}
        </PageToolbar>
        {!manage && <p className="text-xs text-muted-foreground">Only workspace owners and admins can invite or change members.</p>}
        {role === "admin" && <p className="text-xs text-muted-foreground">{ADMIN_PEER_NOTE}</p>}
      </div>

      <MembersTable members={shown} workspaceName={workspaceName} query={query} onClearQuery={() => setQuery("")} notify={push} focusAfterRemove={fallback} />
      {manage && invites.length > 0 && <PendingInvites invites={invites} total={count(invites.length, "invite")} notify={push} focusAfterRevoke={fallback} />}
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </PageContainer>
  );
}
