"use client";

import { Download, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const FAILED = "Couldn't export the report. Try again.";
/** The route's own refusals, written to be read by the person exporting. */
const EXPLAINED = [400, 503];
const REVOKE_AFTER_MS = 40_000;

/** Saves the route's file, or returns what to say instead. A signed-out answer is followed to the sign-in page. */
async function download(href: string): Promise<string | null> {
  const res = await fetch(href);
  if (res.redirected) {
    location.assign(res.url);
    return null;
  }
  const type = res.headers.get("content-type") ?? "";
  // Plain text only: a proxy in front of the app may answer 503 with a page of HTML.
  if (!res.ok || !type.startsWith("text/csv")) return EXPLAINED.includes(res.status) && type.startsWith("text/plain") ? res.text() : FAILED;
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "hourglass-report.csv";
  link.click();
  // Not at once: Safari may still be reading the file after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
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
    try {
      setFailure(await download(href));
    } catch {
      setFailure(FAILED);
    }
    setBusy(false);
  }

  const Icon = busy ? LoaderCircle : Download;
  return (
    <>
      <a href={href} onClick={exportFile} aria-busy={busy || undefined} aria-disabled={busy || undefined} title="Export CSV" className={cn(buttonVariants({ variant: "outline" }), "max-sm:size-9 max-sm:p-0")}>
        <Icon aria-hidden className={cn(busy && "animate-spin motion-reduce:animate-none")} />
        <span className="max-sm:sr-only">Export CSV</span>
      </a>
      {failure && (
        <p role="alert" className="basis-full text-right text-xs text-destructive">
          {failure}
        </p>
      )}
    </>
  );
}

export function ExportLink({ report, query }: { report: "summary" | "detailed" | "weekly"; query: string }) {
  const href = `/reports/export?report=${report}&${query}`;
  // Keyed by the address: a message or a wait belongs to the filters it was asked for.
  return <ExportButton key={href} href={href} />;
}
