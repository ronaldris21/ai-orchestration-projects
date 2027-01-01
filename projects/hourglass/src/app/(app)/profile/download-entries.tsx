"use client";

import { Download } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/input";
import { failureText, loginHref, type ActionFailure } from "@/lib/action-failure";
import { download } from "@/lib/save-file";

/** `refusals` keys the alert. */
type State = { error: string; failure?: ActionFailure; refusals: number } | undefined;

/** `workspaceId`: the one this page shows. The route refuses the address once the session is in another. */
async function downloadEntries(workspaceId: string, prev: State): Promise<State> {
  const unsaved = await download(`/profile/export?workspace=${workspaceId}`);
  if (!unsaved) return undefined;
  const refusals = (prev?.refusals ?? 0) + 1;
  if ("refusal" in unsaved) return { error: unsaved.refusal, refusals };
  // Signed out, the page stays: something typed in it may not be saved yet.
  if ("redirect" in unsaved && new URL(unsaved.redirect).pathname !== "/login") {
    location.assign(unsaved.redirect);
    return undefined;
  }
  const failure = "redirect" in unsaved ? "signed-out" : unsaved.failure;
  return { error: failureText(failure, { tried: "download your time entries", done: null }), failure, refusals };
}

export function DownloadEntries({ workspace }: { workspace: { id: string; name: string } }) {
  const [state, action, pending] = useActionState(downloadEntries.bind(null, workspace.id), undefined);
  return (
    <form action={action} aria-labelledby="your-data" className="flex flex-col gap-4 rounded-lg border bg-background p-6">
      <h2 id="your-data" className="text-lg font-semibold">
        Your data
      </h2>
      <p className="text-sm text-muted-foreground">Every time entry you have stopped in {workspace.name}, as a CSV file for spreadsheets.</p>
      {/* A new node for each refusal, so that the same message is announced again. */}
      <FormError key={state?.refusals} message={state?.error} />
      {state?.failure === "signed-out" && (
        <p className="text-sm">
          <Link href={loginHref("/profile")} target="_blank" className="font-medium text-primary underline underline-offset-4">
            Log in in a new tab
          </Link>
        </p>
      )}
      <div>
        <Button type="submit" size="lg" variant="outline" pending={pending}>
          <Download aria-hidden />
          Download my time entries
        </Button>
      </div>
    </form>
  );
}
