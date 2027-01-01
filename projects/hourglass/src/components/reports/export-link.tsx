"use client";

import { Download, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { download } from "@/lib/save-file";
import { cn } from "@/lib/utils";

const FAILED = "Couldn't export the report. Try again.";

/** Saves the route's file, or returns what to say instead. Sent to another page, signed out for one, the person goes there. */
async function exportReport(href: string): Promise<string | null> {
  const unsaved = await download(href);
  if (!unsaved) return null;
  if ("refusal" in unsaved) return unsaved.refusal;
  if ("failure" in unsaved) return FAILED;
  location.assign(unsaved.redirect);
  return null;
}

/** A link fetched in place, so a refusal shows beside it and the report stays. Opened in a new tab, it is a plain link. */
function ExportButton({ href }: { href: string }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function exportFile(event: React.MouseEvent) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailure(null);
    setFailure(await exportReport(href));
    setBusy(false);
  }

  const Icon = busy ? LoaderCircle : Download;
  return (
    <>
      <a href={href} onClick={exportFile} aria-busy={busy || undefined} aria-disabled={busy || undefined} className={cn(buttonVariants({ variant: "outline" }), "ml-auto")}>
        <Icon aria-hidden className={cn(busy && "animate-spin motion-reduce:animate-none")} />
        Export CSV
      </a>
      {failure && (
        <p role="alert" className="basis-full text-right text-xs text-destructive">
          {failure}
        </p>
      )}
    </>
  );
}

type LinkProps = { report: "summary" | "detailed" | "weekly"; query: string; workspaceId: string };

export function ExportLink({ report, query, workspaceId }: LinkProps) {
  // The workspace this page shows: the route refuses the link once the session is in another.
  const href = `/reports/export?report=${report}&${query}&workspace=${workspaceId}`;
  // Keyed by the address: a message or a wait belongs to the filters it was asked for.
  return <ExportButton key={href} href={href} />;
}
