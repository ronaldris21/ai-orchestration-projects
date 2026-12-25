"use client";

import { useRef, useState } from "react";
import { PageToolbar, ToolbarPage } from "@/components/layout/page";
import { EntryToasts, useEntryToasts } from "@/components/tracker/entry-toasts";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SearchField } from "@/components/ui/search-field";
import { findPeople, type TeamTab } from "@/lib/team-list";
import { InviteDialog } from "./invite-dialog";
import { InviteList } from "./invite-list";
import { MemberList } from "./member-list";
import { TeamTabs } from "./team-tabs";
import type { InviteRow, MemberRow } from "./types";
import { useMemberAsks } from "./use-member-asks";

type Props = {
  tab: TeamTab;
  members: MemberRow[];
  invites: InviteRow[];
  workspaceName: string;
  manage: boolean;
  /** Why the viewer can't do some things, one sentence, or null. */
  note: string | null;
};

const SEARCH = {
  members: { label: "Search members", placeholder: "Search by name or email" },
  invites: { label: "Search invites", placeholder: "Search by email" },
} as const;

/** Team: the members and the pending invites on their own tabs; inviting is a dialog behind one button. */
export function TeamView({ tab, members, invites, workspaceName, manage, note }: Props) {
  // One search per list: what was typed for one says nothing about the other.
  const [queries, setQueries] = useState({ members: "", invites: "" });
  const search = useRef<HTMLInputElement>(null);
  const { toasts, push, dismiss } = useEntryToasts();
  const asks = useMemberAsks(workspaceName, (text) => void push({ kind: "info", text }));

  const query = queries[tab];
  const setQuery = (value: string) => setQueries((all) => ({ ...all, [tab]: value }));
  const clear = () => {
    setQuery("");
    search.current?.focus();
  };

  return (
    <ToolbarPage>
      <PageToolbar title="Team" count={members.length}>
        {manage && <TeamTabs current={tab} counts={{ members: members.length, invites: invites.length }} />}
        <SearchField {...SEARCH[tab]} inputRef={search} value={query} onChange={setQuery} onClear={clear} className="min-w-0 basis-full max-md:order-last md:max-w-60 md:flex-1 md:basis-52" />
        {manage && <InviteDialog />}
      </PageToolbar>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}

      {tab === "invites" ? (
        <InviteList invites={findPeople(invites, query)} total={invites.length} query={query} onClear={clear} asks={asks} />
      ) : (
        <MemberList members={findPeople(members, query)} total={members.length} query={query} onClear={clear} asks={asks} />
      )}

      <ConfirmDialog request={asks.request} onClose={asks.close} returnFocus={asks.returnFocus} />
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </ToolbarPage>
  );
}
