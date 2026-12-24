"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const SHOWN_MS = 3000;

/**
 * Copies an invite link and says so. The link is a secret: it is written to the clipboard only, never put in a tooltip
 * or a label. Where the browser refuses the clipboard, it is shown in a field to copy by hand.
 */
export function CopyLink({ token, describedBy }: { token: string; describedBy?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const link = () => `${window.location.origin}/invite/${token}`;

  async function copy() {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(link());
      setState("copied");
      timer.current = setTimeout(() => setState("idle"), SHOWN_MS);
    } catch {
      setState("failed");
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={copy} aria-describedby={describedBy} className="min-w-27">
        {state === "copied" ? <Check aria-hidden className="text-success" /> : <Copy aria-hidden />}
        {state === "copied" ? "Copied" : "Copy link"}
      </Button>
      <span role="status" className="sr-only">
        {state === "copied" ? "Link copied" : ""}
      </span>
      {state === "failed" && (
        <div className="flex basis-full flex-col gap-1">
          <p role="alert" className="text-xs text-destructive">
            Couldn&apos;t copy. Select the link and copy it.
          </p>
          <Input readOnly autoFocus aria-label="Invite link to copy" value={link()} onFocus={(e) => e.target.select()} />
        </div>
      )}
    </>
  );
}
