"use client";

import { LoaderCircle } from "lucide-react";
import { createContext, useContext, useEffect, useState, useTransition } from "react";
import { cn } from "@/lib/utils";

/** A report that answers faster than this never shows the updating state. */
const UPDATING_DELAY_MS = 200;

type Updating = { pending: boolean; visible: boolean; startTransition: (action: () => void) => void };
const UpdatingContext = createContext<Updating | null>(null);

/** True once `pending` has lasted UPDATING_DELAY_MS, and false again the moment it ends. */
function useAfterDelay(pending: boolean): boolean {
  const [elapsed, setElapsed] = useState(false);
  const [wasPending, setWasPending] = useState(pending);
  if (wasPending !== pending) {
    setWasPending(pending);
    if (!pending) setElapsed(false);
  }
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setElapsed(true), UPDATING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pending]);
  return pending && elapsed;
}

/** Owns the transition that a filter change runs in, so the controls and the results (siblings on the server-rendered page) see the same pending state. */
export function SummaryUpdatingProvider({ children }: { children: React.ReactNode }) {
  const [pending, startTransition] = useTransition();
  const visible = useAfterDelay(pending);
  return <UpdatingContext value={{ pending, visible, startTransition }}>{children}</UpdatingContext>;
}

export function useSummaryUpdating(): Updating {
  const value = useContext(UpdatingContext);
  if (!value) throw new Error("useSummaryUpdating needs a SummaryUpdatingProvider");
  return value;
}

/** The totals and the table: dimmed in place while the next report loads, and marked busy for assistive technology. */
export function SummaryResults({ children }: { children: React.ReactNode }) {
  const { pending, visible } = useSummaryUpdating();
  return (
    <div
      data-testid="summary-results"
      aria-busy={pending || undefined}
      className={cn("flex flex-col gap-3 transition-opacity duration-(--duration-base)", visible && "opacity-60")}
    >
      {children}
    </div>
  );
}

/** "Updating…" with a spinner, in space that is always reserved; the polite status announces it once. */
export function UpdatingIndicator() {
  const { visible } = useSummaryUpdating();
  return (
    <>
      {/* Beside the date field from `lg`; below it just under that row. It never takes room, so nothing moves. */}
      <div className={cn("absolute top-full right-0 z-10 flex items-center gap-2 rounded-md bg-background text-xs whitespace-nowrap text-muted-foreground lg:top-1/2 lg:right-full lg:mr-3 lg:-translate-y-1/2", !visible && "invisible")} aria-hidden>
        <LoaderCircle data-slot="spinner" className="size-4 animate-spin motion-reduce:animate-none" />
        Updating…
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {visible ? "Updating report" : ""}
      </p>
    </>
  );
}
