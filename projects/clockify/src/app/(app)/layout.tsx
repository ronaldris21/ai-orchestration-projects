import { AppShell } from "@/components/shell/app-shell";
import { getDb } from "@/db/client";
import { getContext } from "@/server/context";
import { listMemberships } from "@/server/workspaces";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  const memberships = await listMemberships(getDb(), ctx.user.id);
  return (
    <AppShell user={{ name: ctx.user.name, email: ctx.user.email }} workspace={ctx.workspace} workspaces={memberships.map((m) => m.workspace)}>
      {children}
    </AppShell>
  );
}
