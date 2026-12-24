"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const CONFIRM_MS = 3000;

/** Copies an invite's link. The link is a secret: it goes to the clipboard, and on screen only if copying fails. */
export function CopyLink({ token, email }: { token: string; email?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const link = () => `${window.location.origin}/invite/${token}`;
  const copied = state === "copied";

  async function copy() {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(link());
      setState("copied");
      timer.current = setTimeout(() => setState("idle"), CONFIRM_MS);
    } catch {
      setState("failed");
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={copy} aria-label={email && `${copied ? "Copied link" : "Copy link"} for ${email}`}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copied ? "Copied" : "Copy link"}
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? "Link copied" : ""}
      </span>
      {state === "failed" && (
        <label className="flex basis-full flex-col gap-1 text-xs text-destructive">
          Couldn&apos;t copy. Select the link and copy it.
          <Input readOnly autoFocus value={link()} onFocus={(e) => e.target.select()} className="text-foreground" />
        </label>
      )}
    </>
  );
}
