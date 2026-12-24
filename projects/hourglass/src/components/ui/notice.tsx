"use client";

import { CircleAlert, CircleCheck, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

export type Notice = {
  text: string;
  /** One follow-up, such as taking the change back. */
  action?: { label: string; run: () => void };
  /** Takes focus, for a change that removed the control that had it. */
  focus?: boolean;
  /** The change was refused. */
  failed?: boolean;
};

const SHOWN_MS = 10_000;

export function useNotice() {
  const [notice, setNotice] = useState<(Notice & { id: number }) | null>(null);
  const show = useCallback((next: Notice) => setNotice((last) => ({ ...next, id: (last?.id ?? 0) + 1 })), []);
  const dismiss = useCallback(() => setNotice(null), []);
  return { notice, show, dismiss };
}

/** Says what a change did, at the bottom of the screen. It waits while the pointer or the focus is on it. */
export function NoticeBar({ notice, onDismiss }: { notice: (Notice & { id: number }) | null; onDismiss: () => void }) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!notice || held) return;
    const timeout = setTimeout(onDismiss, SHOWN_MS);
    return () => clearTimeout(timeout);
  }, [notice, held, onDismiss]);

  return (
    // Always in the page: a live region that appears together with its text is not announced everywhere.
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-40 flex justify-center sm:justify-end">
      {notice && (
        <div
          key={notice.id}
          data-testid="notice"
          tabIndex={-1}
          ref={(el) => {
            if (el && notice.focus && !notice.action) el.focus();
          }}
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
          className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-lg border bg-popover py-2 pr-2 pl-3 text-sm text-popover-foreground shadow-md outline-none transition duration-(--duration-base) focus-visible:ring-2 focus-visible:ring-ring starting:translate-y-2 starting:opacity-0"
        >
          {notice.failed ? <CircleAlert aria-hidden className="size-4 shrink-0 text-destructive" /> : <CircleCheck aria-hidden className="size-4 shrink-0 text-success" />}
          <span className="min-w-0 flex-1 break-words">{notice.text}</span>
          {notice.action && (
            <Button
              variant="outline"
              size="sm"
              autoFocus={notice.focus}
              onClick={() => {
                notice.action?.run();
                onDismiss();
              }}
            >
              {notice.action.label}
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={onDismiss}>
            <X />
          </Button>
        </div>
      )}
    </div>
  );
}
