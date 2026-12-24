"use client";

import { Search } from "lucide-react";
import { useState } from "react";
import { PageContainer } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { NoticeBar, useNotice } from "@/components/ui/notice";
import { matchesPerson } from "@/app/(app)/team/people";
import { InviteForm } from "./invite-form";
import { InviteList, type InviteRow } from "./invite-list";
import { MemberList, type MemberRow } from "./member-list";

/** From this many people up, the list gets a search field. */
const SEARCH_FROM = 10;

type Props = {
  viewerRole: MemberRow["role"];
  manage: boolean;
  workspaceName: string;
  members: MemberRow[];
  invites: InviteRow[];
};

/** Why some controls are missing, for everyone who is missing some. */
function restriction(viewerRole: MemberRow["role"]) {
  if (viewerRole === "member") return "Only workspace owners and admins can invite or change members.";
  if (viewerRole === "admin") return "Only the owner can change or remove admins. The owner can't be changed or removed.";
  return null;
}

/** Team: the people are the page; inviting is one row beside the title. */
export function TeamView({ viewerRole, manage, workspaceName, members, invites }: Props) {
  const [query, setQuery] = useState("");
  const { notice, show, dismiss } = useNotice();
  const note = restriction(viewerRole);
  const searchable = members.length >= SEARCH_FROM;
  const shown = searchable ? members.filter((m) => matchesPerson(m, query)) : members;

  return (
    <PageContainer className="gap-4">
      <div className="flex flex-col gap-2" data-ux="page-toolbar">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-h-10 items-baseline gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">Team</h1>
            <p className="text-sm text-muted-foreground tabular-nums">{members.length === 1 ? "1 person" : `${members.length} people`}</p>
          </div>
          {manage && <InviteForm />}
        </div>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>

      {searchable && (
        <div className="relative max-w-72">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input type="search" aria-label="Search people" placeholder="Search by name or email" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
        </div>
      )}

      <section aria-label="Members" data-ux="data" className="@container overflow-hidden rounded-lg border bg-card shadow-xs">
        {shown.length === 0 ? (
          <EmptyState
            title={`No one matches “${query.trim()}”`}
            description="Try part of a name or an email address."
            action={
              <Button variant="outline" onClick={() => setQuery("")}>
                Clear search
              </Button>
            }
          />
        ) : (
          <MemberList members={shown} viewerRole={viewerRole} workspaceName={workspaceName} onNotice={show} />
        )}
      </section>

      {invites.length > 0 && <InviteList invites={invites} onNotice={show} />}
      <NoticeBar notice={notice} onDismiss={dismiss} />
    </PageContainer>
  );
}
