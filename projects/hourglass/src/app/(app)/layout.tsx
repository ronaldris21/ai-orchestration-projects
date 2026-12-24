import { Logo } from "@/components/brand/logo";
import { AppShell } from "@/components/shell/app-shell";
import { HOME_HREF, NAV_SECTIONS } from "@/config/navigation";
import { displayPrefs } from "@/lib/format";
import { FormatProvider } from "@/lib/format/provider";
import { initials } from "@/lib/initials";
import { getMyWorkspaces } from "@/server/account";
import { getContext, getSession } from "@/server/context";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  const session = await getSession();
  const workspaces = session ? await getMyWorkspaces(session) : [ctx.workspace];
  return (
    <AppShell
      logo={<Logo />}
      homeHref={HOME_HREF}
      homeLabel="Hourglass home"
      nav={NAV_SECTIONS}
      user={{ name: ctx.user.name, email: ctx.user.email, initials: initials(ctx.user.name) }}
      workspace={ctx.workspace}
      workspaces={workspaces}
    >
      <FormatProvider prefs={displayPrefs(ctx.user)}>{children}</FormatProvider>
    </AppShell>
  );
}
