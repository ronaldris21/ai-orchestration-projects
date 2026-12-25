"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const nothing = () => () => {};

/** The invite's full address. It is a secret: it is shown or copied, never put in a tooltip or a log. */
export function useInviteLink(token: string): string {
  const origin = useSyncExternalStore(
    nothing,
    () => window.location.origin,
    () => "",
  );
  return `${origin}/invite/${token}`;
}

/**
 * Copies the invite link and says so on the button itself, so that nothing is drawn over the page. Where the browser
 * refuses the clipboard, the link appears in a selected field to copy by hand.
 */
export function CopyLink({ token, email }: { token: string; email: string }) {
  const link = useInviteLink(token);
  const [state, setState] = useState<"idle" | "copied" | "refused">("idle");

  useEffect(() => {
    if (state !== "copied") return;
    const t = setTimeout(() => setState("idle"), 3000);
    return () => clearTimeout(t);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setState("copied");
    } catch {
      setState("refused");
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" aria-label={state === "copied" ? undefined : `Copy link for ${email}`} onClick={() => void copy()} className="min-w-28">
        {state === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
        {state === "copied" ? "Copied" : "Copy link"}
      </Button>
      <span role="status" className="sr-only">
        {state === "copied" ? "Link copied" : ""}
      </span>
      {state === "refused" && (
        <Input
          readOnly
          autoFocus
          aria-label={`Invite link for ${email}. The browser did not allow copying, so copy it from here.`}
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          className="order-last basis-full text-xs"
        />
      )}
    </>
  );
}
