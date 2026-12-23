import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/brand/logo";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getSession } from "@/server/context";
import { previewInviteByToken } from "@/server/signup";
import { AcceptInviteForm } from "./accept-form";

export const metadata: Metadata = { title: "Join a workspace" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [invite, session] = await Promise.all([previewInviteByToken(token), getSession()]);
  const here = `/invite/${encodeURIComponent(token)}`;

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-muted/40 p-4">
      <Logo />
      <div className="flex w-full max-w-sm flex-col gap-4 rounded-xl border bg-background p-6 shadow-sm">
        {!invite ? (
          <>
            <h1 className="text-xl font-semibold">Invite not available</h1>
            <p className="text-sm text-muted-foreground">This invite link is invalid, was already used, or has expired. Ask your workspace admin for a new one.</p>
          </>
        ) : (
          <>
            <h1 className="text-xl font-semibold">Join {invite.workspaceName}</h1>
            <p className="text-sm text-muted-foreground">
              You’ve been invited to join as {invite.role === "admin" ? "an admin" : "a member"}.
            </p>
            {session ? (
              <AcceptInviteForm token={token} signedInAs={session.user.email} />
            ) : (
              <div className="flex flex-col gap-2">
                <Link className={cn(buttonVariants({ size: "lg" }))} href={`/signup?invite=${encodeURIComponent(token)}`}>
                  Create an account to join
                </Link>
                <Link className={cn(buttonVariants({ variant: "outline", size: "lg" }))} href={`/login?next=${encodeURIComponent(here)}`}>
                  I already have an account
                </Link>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
