import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Logo } from "@/components/shell/logo";
import { getOptionalContext, getSession } from "@/server/context";
import { CreateWorkspaceForm } from "./create-workspace-form";

export const metadata: Metadata = { title: "Create a workspace" };

/** Where getContext() sends a signed-in user who belongs to no workspace (e.g. after being removed from one). */
export default async function WelcomePage() {
  if (!(await getSession())) redirect("/login");
  if (await getOptionalContext()) redirect("/tracker");
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-muted/40 p-4">
      <Logo />
      <div className="w-full max-w-sm rounded-xl border bg-background p-6 shadow-sm">
        <CreateWorkspaceForm />
      </div>
    </div>
  );
}
