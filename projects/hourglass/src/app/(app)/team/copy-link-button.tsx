"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

/** `navigator.clipboard` is missing on insecure origins: that is a failure to report, like a refused write. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

type Props = { token: string; email: string; onFail?: () => void };

/** Copies an invite link and says so. The link is a secret: it stays out of labels, tooltips and logs. */
export function CopyLinkButton({ token, email, onFail }: Props) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const t = setTimeout(() => setState("idle"), 3000);
    return () => clearTimeout(t);
  }, [state]);

  async function copy() {
    const ok = await copyText(`${window.location.origin}/invite/${token}`);
    setState(ok ? "copied" : "failed");
    if (!ok) onFail?.();
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" aria-label={`Copy link for ${email}`} onClick={copy} className="min-w-24">
        {state === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
        {state === "copied" ? "Copied" : "Copy link"}
      </Button>
      <span role="status" className="sr-only">
        {state === "copied" && `Invite link for ${email} copied.`}
        {state === "failed" && "Couldn't copy the link. Select it and copy it by hand."}
      </span>
    </>
  );
}
