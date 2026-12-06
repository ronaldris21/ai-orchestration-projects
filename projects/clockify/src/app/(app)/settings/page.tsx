import type { Metadata } from "next";
import { getContext } from "@/server/context";
import { canManageTeam } from "@/server/roles";
import { initials } from "@/components/shell/top-bar-menus";
import { WorkspaceNameForm } from "./workspace-name-form";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { workspace, role } = await getContext();
  const manage = canManageTeam(role);
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <div className="flex flex-col gap-6 md:flex-row">
        <nav aria-label="Settings sections" className="flex shrink-0 flex-row gap-1 md:w-48 md:flex-col">
          <span aria-current="page" className="rounded-md border bg-background px-3 py-1.5 text-sm font-medium">
            General
          </span>
        </nav>
        <section className="flex min-w-0 flex-1 flex-col gap-3">
          <h2 className="text-sm font-semibold">Workspace info</h2>
          <div className="flex flex-wrap items-center gap-4 rounded-lg border bg-background p-5">
            <span className="flex size-12 items-center justify-center rounded-md bg-primary text-lg font-semibold text-primary-foreground">
              {initials(workspace.name)}
            </span>
            <WorkspaceNameForm name={workspace.name} canEdit={manage} />
          </div>
          {!manage && <p className="text-sm text-muted-foreground">Only owners and admins can change workspace settings.</p>}
        </section>
      </div>
    </div>
  );
}
