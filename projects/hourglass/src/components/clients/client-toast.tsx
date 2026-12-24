"use client";

import { CircleAlert, CircleCheck, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

export type ClientToastData = {
  key: number;
  clientId: string;
  kind: "info" | "error";
  text: string;
  undo?: () => void;
  link?: { href: string; label: string; newTab?: boolean };
  /** An Undo that did not go through: stays until it works or is dismissed, whatever else is said. */
  kept?: boolean;
  /** For someone using the keyboard: focus goes to Undo if this still answers true when it can. */
  focusUndo?: () => boolean;
};

const SHORT_MS = 6000;
const ACTION_MS = 10000;

/** `undos`: what can still be undone. `notice`: the latest thing said that offers no Undo. */
type Toasts = { undos: ClientToastData[]; notice: ClientToastData | null };

function withToast(now: Toasts, toast: ClientToastData): Toasts {
  if (!toast.undo) return { ...now, notice: toast };
  // A newer offer takes an older one's place, but not that of an Undo which failed and waits to be pressed again.
  const staying = now.undos.filter((u) => u.clientId !== toast.clientId && (u.kept || toast.kept));
  return { undos: [...staying, toast], notice: null };
}

export function useClientToasts() {
  const [toasts, setToasts] = useState<Toasts>({ undos: [], notice: null });
  const sent = useRef(0);
  const notify = (toast: Omit<ClientToastData, "key">) => {
    const key = ++sent.current;
    setToasts((now) => withToast(now, { ...toast, key }));
  };
  /** The client's Undo has worked, or no longer can. */
  const settle = (clientId: string) => setToasts((now) => ({ ...now, undos: now.undos.filter((u) => u.clientId !== clientId) }));
  const dismiss = useCallback(
    (key: number) => setToasts((now) => ({ undos: now.undos.filter((u) => u.key !== key), notice: now.notice?.key === key ? null : now.notice })),
    [],
  );
  return { toasts, notify, settle, dismiss };
}

type Props = {
  toasts: Toasts;
  /** A dialog is still open over the page, so focus is not ours to move yet. */
  held: boolean;
  onDismiss: (key: number) => void;
};

/** Bottom-right notices for the Clients page. The live region is always there, so a screen reader hears what arrives. */
export function ClientToasts({ toasts, held, onDismiss }: Props) {
  const shown = toasts.notice ? [...toasts.undos, toasts.notice] : toasts.undos;
  return (
    <div aria-live="polite" className="fixed right-4 bottom-4 z-50 flex flex-col items-end gap-2">
      {shown.map((toast) => (
        <ClientToast key={toast.key} toast={toast} held={held} onDismiss={onDismiss} />
      ))}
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

function useFocusOnce(wanted: ClientToastData["focusUndo"], held: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  const pending = useRef(wanted);
  useEffect(() => {
    const still = pending.current;
    if (held || !still) return;
    pending.current = undefined;
    if (still()) ref.current?.focus();
  }, [held]);
  return ref;
}

function ToastIcon({ kind }: { kind: ClientToastData["kind"] }) {
  const Icon = kind === "error" ? CircleAlert : CircleCheck;
  return <Icon className={`mt-0.5 size-4 shrink-0 ${kind === "error" ? "text-destructive" : "text-success"}`} aria-hidden />;
}

function ToastLink({ link }: { link: NonNullable<ClientToastData["link"]> }) {
  return (
    <Link href={link.href} target={link.newTab ? "_blank" : undefined} className="font-medium underline underline-offset-4 hover:text-primary">
      {link.label}
    </Link>
  );
}

/** A sentence plus, optionally, an Undo button or a link. Its time stops while it is under the pointer or has focus. */
function ClientToast({ toast, held, onDismiss }: Omit<Props, "toasts"> & { toast: ClientToastData }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const textId = useId();
  const undoRef = useFocusOnce(toast.focusUndo, held);
  const dismiss = useCallback(() => onDismiss(toast.key), [onDismiss, toast.key]);
  const ms = toast.undo || toast.link ? ACTION_MS : SHORT_MS;
  useCountdown(toast.kept ? null : ms, hovered || focused, dismiss);

  return (
    <div
      data-testid="client-toast"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}
      onKeyDown={(e) => e.key === "Escape" && dismiss()}
      className="flex max-w-sm items-start gap-3 rounded-lg border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-md"
    >
      <ToastIcon kind={toast.kind} />
      <div className="flex flex-col items-start gap-1">
        <p id={textId}>{toast.text}</p>
        {toast.link && <ToastLink link={toast.link} />}
      </div>
      {toast.undo && (
        <Button ref={undoRef} variant="ghost" size="sm" className="-my-1 -mr-2 shrink-0" aria-describedby={textId} onClick={toast.undo}>
          Undo
        </Button>
      )}
      {toast.kept && (
        <Button variant="ghost" size="icon-sm" className="-my-1 -mr-2 shrink-0" aria-label="Dismiss" onClick={dismiss}>
          <X />
        </Button>
      )}
    </div>
  );
}
