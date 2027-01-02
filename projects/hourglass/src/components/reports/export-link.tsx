"use client";

import { Download, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { useSummaryUpdating } from "@/components/reports/summary-updating";
import { buttonVariants } from "@/components/ui/button";
import { exportLabel, type ExportedReport } from "@/lib/reports/export-label";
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

/**
 * A link fetched in place, so a refusal shows beside it and the report stays. Opened in a new tab, it is a plain link.
 * On a phone it is the icon alone, with the same name.
 */
function ExportButton({ href, label }: { href: string; label: string }) {
  const { pending } = useSummaryUpdating();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function exportFile(event: React.MouseEvent) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (busy || pending) return;
    setBusy(true);
    setFailure(null);
    setFailure(await exportReport(href));
    setBusy(false);
  }

  const Icon = busy ? LoaderCircle : Download;
  return (
    <>
      {/* No address while a filter change loads, so no click, key or new tab can ask for the report being replaced. */}
      <a
        href={pending ? undefined : href}
        role="link"
        tabIndex={0}
        onClick={exportFile}
        aria-busy={busy || undefined}
        aria-disabled={busy || pending || undefined}
        className={cn(buttonVariants({ variant: "outline", size: "sm" }), "relative ml-auto max-sm:w-8 max-sm:px-0")}
      >
        <Icon aria-hidden className={cn(busy && "animate-spin motion-reduce:animate-none")} />
        <span className="max-sm:sr-only">{label}</span>
      </a>
      {failure && (
        <p role="alert" className="basis-full text-right text-xs text-destructive">
          {failure}
        </p>
      )}
    </>
  );
}

/** `count` is how many rows the file holds, over every page of the report. */
type LinkProps = { report: ExportedReport; query: string; workspaceId: string; count: number };

export function ExportLink({ report, query, workspaceId, count }: LinkProps) {
  // The workspace this page shows: the route refuses the link once the session is in another.
  const href = `/reports/export?report=${report}&${query}&workspace=${workspaceId}`;
  // Keyed by the address: a message or a wait belongs to the filters it was asked for.
  return <ExportButton key={href} href={href} label={exportLabel(report, count)} />;
}
