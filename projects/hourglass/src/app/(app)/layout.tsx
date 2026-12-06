import { AppShell } from "@/components/shell/app-shell";
import { getMyWorkspaces } from "@/server/account";
import { getContext, getSession } from "@/server/context";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  const session = await getSession();
  const workspaces = session ? await getMyWorkspaces(session) : [ctx.workspace];
  return (
    <AppShell user={{ name: ctx.user.name, email: ctx.user.email }} workspace={ctx.workspace} workspaces={workspaces}>
      {children}
    </AppShell>
  );
}
