"use client";

import { CircleAlert, CircleCheck, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

export type ClientToastData = {
  key: number;
  kind: "info" | "error";
  text: string;
  undo?: () => void;
  link?: { href: string; label: string };
  /** Stays until it is replaced or dismissed: an Undo that got no answer and can be pressed again. */
  sticky?: boolean;
  /** Focus goes to Undo, for someone who is using the keyboard. */
  focusUndo?: boolean;
};

const SHORT_MS = 6000;
const ACTION_MS = 10000;

type Props = {
  toast: ClientToastData | null;
  /** A dialog is still open over the page, so focus is not ours to move yet. */
  held: boolean;
  onDismiss: () => void;
};

/** Bottom-right notice for the Clients page. The live region is always there, so a screen reader hears what arrives. */
export function ClientToasts({ toast, held, onDismiss }: Props) {
  return (
    <div aria-live="polite" className="fixed right-4 bottom-4 z-50">
      {toast && <ClientToast key={toast.key} toast={toast} held={held} onDismiss={onDismiss} />}
    </div>
  );
}

/** Calls `onElapsed` once `ms` have passed that were not spent paused. `null` never elapses. */
function useCountdown(ms: number | null, paused: boolean, onElapsed: () => void) {
  const left = useRef(ms);
  useEffect(() => {
    const wait = left.current;
    if (paused || wait === null) return;
    const started = Date.now();
    const t = setTimeout(onElapsed, wait);
    return () => {
      clearTimeout(t);
      left.current = wait - (Date.now() - started);
    };
  }, [paused, onElapsed]);
}

function useFocusOnce(wanted: boolean, held: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  const pending = useRef(wanted);
  useEffect(() => {
    if (held || !pending.current) return;
    pending.current = false;
    ref.current?.focus();
  }, [held]);
  return ref;
}

function ToastIcon({ kind }: { kind: ClientToastData["kind"] }) {
  const Icon = kind === "error" ? CircleAlert : CircleCheck;
  return <Icon className={`mt-0.5 size-4 shrink-0 ${kind === "error" ? "text-destructive" : "text-success"}`} aria-hidden />;
}

/** A sentence plus, optionally, an Undo button or a link. Its time stops while it is under the pointer or has focus. */
function ClientToast({ toast, held, onDismiss }: Props & { toast: ClientToastData }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const textId = useId();
  const undoRef = useFocusOnce(toast.focusUndo ?? false, held);
  const ms = toast.undo || toast.link ? ACTION_MS : SHORT_MS;
  useCountdown(toast.sticky ? null : ms, hovered || focused, onDismiss);

  return (
    <div
      role={toast.kind === "error" ? "alert" : undefined}
      data-testid="client-toast"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}
      className="flex max-w-sm items-start gap-3 rounded-lg border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-md"
    >
      <ToastIcon kind={toast.kind} />
      <div className="flex flex-col items-start gap-1">
        <p id={textId}>{toast.text}</p>
        {toast.link && (
          <Link href={toast.link.href} className="font-medium underline underline-offset-4 hover:text-primary">
            {toast.link.label}
          </Link>
        )}
      </div>
      {toast.undo && (
        <Button ref={undoRef} variant="ghost" size="sm" className="-my-1 -mr-2 shrink-0" aria-describedby={textId} onClick={toast.undo}>
          Undo
        </Button>
      )}
      {toast.sticky && (
        <Button variant="ghost" size="icon-sm" className="-my-1 -mr-2 shrink-0" aria-label="Dismiss" onClick={onDismiss}>
          <X />
        </Button>
      )}
    </div>
  );
}
