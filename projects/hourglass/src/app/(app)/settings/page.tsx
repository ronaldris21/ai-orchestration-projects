import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { initials } from "@/lib/initials";
import { getContext } from "@/server/context";
import { canManageTeam } from "@/server/roles";
import { getWorkspaceContents, WORKSPACE_GRACE_DAYS } from "@/server/workspace-deletion";
import { BillingSection } from "./billing-section";
import { DeleteWorkspace } from "./delete-workspace";
import { WorkspaceNameForm } from "./workspace-name-form";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const ctx = await getContext();
  const { workspace, role } = ctx;
  const manage = canManageTeam(role);
  const contents = await getWorkspaceContents(ctx);
  return (
    <PageContainer>
      <PageHeader title="Settings" />
      <div className="@container">
        <div className="flex flex-col gap-6 @[720px]:flex-row">
          <nav aria-label="Settings sections" className="flex shrink-0 gap-1 @[720px]:w-48 @[720px]:flex-col">
            <span aria-current="page" className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground">
              General
            </span>
          </nav>
          <section className="flex min-w-0 flex-1 flex-col gap-3">
            <h2 className="text-base font-semibold">Workspace</h2>
            <div className="flex flex-wrap items-center gap-4 rounded-lg border bg-card p-5 shadow-xs">
              <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-primary text-lg font-semibold text-primary-foreground">
                {initials(workspace.name)}
              </span>
              <WorkspaceNameForm name={workspace.name} canEdit={manage} />
            </div>
            {!manage && <p className="text-sm text-muted-foreground">Only owners and admins can change workspace settings.</p>}
            <BillingSection ctx={ctx} />
            {contents && <DeleteWorkspace key={workspace.id} workspaceId={workspace.id} name={workspace.name} contents={contents} graceDays={WORKSPACE_GRACE_DAYS} />}
          </section>
        </div>
      </div>
    </PageContainer>
  );
}
