"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

const CONFIRM_MS = 2_000;

/** Copies an invite link and says so on itself. The link is a secret: it is never put in a tooltip, a name or a log. */
export function CopyLinkButton({ link, label, onFail }: { link: string; label: string; onFail?: () => void }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      return onFail?.();
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), CONFIRM_MS);
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" aria-label={copied ? `Copied. ${label}` : label} onClick={() => void copy()} className="min-w-28">
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copied ? "Copied" : "Copy link"}
      </Button>
      <span role="status" className="sr-only">
        {copied ? "Invite link copied" : ""}
      </span>
    </>
  );
}
