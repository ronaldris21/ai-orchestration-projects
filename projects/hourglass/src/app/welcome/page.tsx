import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/brand/logo";
import { buttonVariants } from "@/components/ui/button";
import { DeletedWorkspaces } from "@/components/workspaces/deleted-workspaces";
import { HOME_HREF } from "@/config/home";
import { displayPrefs } from "@/lib/format";
import { FormatProvider } from "@/lib/format/provider";
import { cn } from "@/lib/utils";
import { getOptionalContext, getSession } from "@/server/context";
import { listDeletedWorkspaces } from "@/server/workspace-deletion";
import { CreateWorkspaceForm } from "./create-workspace-form";

export const metadata: Metadata = { title: "Create a workspace" };

/** Where getContext() sends a signed-in user who belongs to no workspace (e.g. after being removed from one). */
export default async function WelcomePage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (await getOptionalContext()) redirect(HOME_HREF);
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-muted/40 p-4">
      <Logo />
      <div className="w-full max-w-sm rounded-xl border bg-background p-6 shadow-sm">
        <CreateWorkspaceForm />
      </div>
      <div className="w-full max-w-sm empty:hidden">
        <FormatProvider prefs={displayPrefs(session.user)}>
          <DeletedWorkspaces workspaces={await listDeletedWorkspaces(session)} />
        </FormatProvider>
      </div>
      <Link href="/account/delete" className={cn(buttonVariants({ variant: "destructive" }), "border-input bg-card")}>
        Delete my account
      </Link>
    </div>
  );
}
