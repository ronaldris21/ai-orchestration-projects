import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Account deleted", robots: { index: false } };

/** Open to everyone and the same for everyone: it reads nothing, so it can't tell who had an account. */
export default function AccountDeletedPage() {
  return (
    <>
      <h1 className="text-xl font-semibold">Your account is deleted</h1>
      <div className="flex flex-col gap-3 text-sm leading-6">
        <p>
          Time you recorded in a team’s workspace stays there, as from a deleted person, for as long as the team keeps it. What you wrote in the descriptions stays with
          it.
        </p>
        <p>
          Backups made before the deletion still hold your data until newer ones replace them. We keep the ten most recent, one for each release, so there is no fixed
          number of days.
        </p>
        <p>
          <Link href="/privacy" className="font-medium text-primary underline underline-offset-4">
            Privacy
          </Link>{" "}
          says what else is kept, and for how long.
        </p>
      </div>
      <Link href="/" className={cn(buttonVariants({ variant: "outline", size: "lg" }))}>
        Go to the start page
      </Link>
    </>
  );
}
