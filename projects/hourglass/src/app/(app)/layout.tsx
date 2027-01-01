import { cookies } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { Logo } from "@/components/brand/logo";
import { KeepSignedIn } from "@/components/layout/keep-signed-in";
import { AppShell } from "@/components/shell/app-shell";
import { HeaderTimer } from "@/components/tracker/header-timer";
import { HOME_HREF, NAV_SECTIONS } from "@/config/navigation";
import { displayPrefs } from "@/lib/format";
import { FormatProvider } from "@/lib/format/provider";
import { initials } from "@/lib/initials";
import { readStopIntent, STOP_INTENT_COOKIE } from "@/lib/stop-intent";
import { getMyWorkspaces } from "@/server/account";
import { getContext, getSession, getSessionRenewal } from "@/server/context";
import { getTimerAction } from "./tracker/actions";

/** The header's timer must not take the page down with it: unread here, the browser reads it again. */
function unread(err: unknown): null {
  unstable_rethrow(err);
  return null;
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  const session = await getSession();
  const [workspaces, timer, jar] = await Promise.all([session ? getMyWorkspaces(session) : [ctx.workspace], getTimerAction().catch(unread), cookies()]);
  const renewal = await getSessionRenewal();
  return (
    <FormatProvider prefs={displayPrefs(ctx.user)}>
      {renewal && <KeepSignedIn renewInMs={renewal.renewInMs} />}
      <AppShell
        logo={<Logo />}
        homeHref={HOME_HREF}
        homeLabel="Hourglass home"
        nav={NAV_SECTIONS}
        user={{ name: ctx.user.name, email: ctx.user.email, initials: initials(ctx.user.name) }}
        workspace={ctx.workspace}
        workspaces={workspaces}
        status={<HeaderTimer initial={timer} stopping={readStopIntent(jar.get(STOP_INTENT_COOKIE)?.value)} />}
      >
        {children}
      </AppShell>
    </FormatProvider>
  );
}
