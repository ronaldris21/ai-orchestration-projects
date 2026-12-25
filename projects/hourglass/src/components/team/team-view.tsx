"use client";

import { Search } from "lucide-react";
import { useState } from "react";
import { PageToolbar, ToolbarPage } from "@/components/layout/page";
import { EntryToasts, useEntryToasts } from "@/components/tracker/entry-toasts";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormError, Input } from "@/components/ui/input";
import { findPeople, SEARCH_FROM } from "@/lib/team-list";
import { InviteForm, useInvite } from "./invite-form";
import { InviteList } from "./invite-list";
import { InviteResult } from "./invite-result";
import { MemberList } from "./member-list";
import type { InviteRow, MemberRow } from "./types";
import { useMemberAsks } from "./use-member-asks";

type Props = {
  members: MemberRow[];
  invites: InviteRow[];
  workspaceName: string;
  manage: boolean;
  /** Why the viewer can't do some things, one sentence, or null. */
  note: string | null;
};

/** Team: the people first; inviting is one compact row next to the title. */
export function TeamView({ members, invites, workspaceName, manage, note }: Props) {
  const [query, setQuery] = useState("");
  const invite = useInvite();
  const { toasts, push, dismiss } = useEntryToasts();
  const say = (text: string) => void push({ kind: "info", text });
  const asks = useMemberAsks(workspaceName, say);
  const searchable = members.length >= SEARCH_FROM;

  return (
    <ToolbarPage>
      <PageToolbar title="Team">
        {manage && <InviteForm invite={invite} />}
        {searchable && (
          <div className="relative min-w-0 basis-full md:ml-auto md:basis-52">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input type="search" aria-label="Search members" placeholder="Search by name or email" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
          </div>
        )}
      </PageToolbar>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      <FormError message={invite.error} />
      {invite.made && <InviteResult invite={invite.made} onCopied={say} onDismiss={invite.dismiss} />}

      <MemberList members={findPeople(members, searchable ? query : "")} total={members.length} asks={asks} />
      {invites.length > 0 && <InviteList invites={invites} asks={asks} say={say} />}
      {manage && <p className="text-xs text-muted-foreground">Admins manage clients, projects, tags and the team. Members track time.</p>}

      <ConfirmDialog request={asks.request} onClose={asks.close} returnFocus={asks.returnFocus} />
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </ToolbarPage>
  );
}
