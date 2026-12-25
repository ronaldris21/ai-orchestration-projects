"use client";

import { Download } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/input";
import { actionFailure, failureText, loginHref, type ActionFailure } from "@/lib/action-failure";
import { downloadMyEntries } from "./actions";

function saveFile(name: string, csv: string) {
  const href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  Object.assign(document.createElement("a"), { href, download: name }).click();
  // Not at once: Safari may still be reading the file after the click returns.
  setTimeout(() => URL.revokeObjectURL(href), 40_000);
}

/** `refusals` keys the alert. */
type State = { error: string; failure?: ActionFailure; refusals: number } | undefined;

async function download(prev: State): Promise<State> {
  const refusals = (prev?.refusals ?? 0) + 1;
  try {
    const file = await downloadMyEntries();
    if (!file.ok) return { error: file.error, refusals };
    saveFile(file.name, file.csv);
  } catch (e) {
    const failure = await actionFailure(e);
    return { error: failureText(failure, { tried: "download your time entries", done: "your file was made" }), failure, refusals };
  }
}

export function DownloadEntries() {
  const [state, action, pending] = useActionState(download, undefined);
  return (
    <form action={action} aria-labelledby="your-data" className="flex flex-col gap-4 rounded-lg border bg-background p-6">
      <h2 id="your-data" className="text-lg font-semibold">
        Your data
      </h2>
      <p className="text-sm text-muted-foreground">Every time entry you have stopped in this workspace, as a CSV file for spreadsheets.</p>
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
