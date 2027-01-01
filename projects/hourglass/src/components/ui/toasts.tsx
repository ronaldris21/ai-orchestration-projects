"use client";

import { CircleAlert, CircleCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

export type Toast = { key: number; kind: "info" | "error"; text: string; undo?: () => void };

/** How long the Undo of a delete stays on screen. The server keeps what was deleted longer (UNDO_WINDOW_SECONDS). */
export const UNDO_TOAST_MS = 6_000;
const TOAST_MS = 5_000;
const MAX_TOASTS = 3;

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const dismiss = useCallback((key: number) => setToasts((all) => all.filter((t) => t.key !== key)), []);
  const push = useCallback((toast: Omit<Toast, "key">) => {
    const key = ++next.current;
    setToasts((all) => [...all, { ...toast, key }].slice(-MAX_TOASTS));
    return key;
  }, []);
  return { toasts, push, dismiss };
}

/** Bottom-right notices: a sentence, and for a delete an Undo button. Errors are announced at once. */
export function Toasts({ toasts, onDismiss }: { toasts: readonly Toast[]; onDismiss: (key: number) => void }) {
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-4 z-50 flex max-w-sm flex-col items-end gap-2">
      {toasts.map((toast) => (
        <ToastCard key={toast.key} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
}

function ToastCard({ toast, onDismiss }: { toast: Toast; onDismiss: (key: number) => void }) {
  const { key, undo } = toast;
  useEffect(() => {
    const t = setTimeout(() => onDismiss(key), undo ? UNDO_TOAST_MS : TOAST_MS);
    return () => clearTimeout(t);
  }, [key, undo, onDismiss]);

  return (
    <div
      role={toast.kind === "error" ? "alert" : "status"}
      // The name the specs know it by, from when only the entry list showed one.
      data-testid="entry-toast"
      className="pointer-events-auto flex items-start gap-3 rounded-lg border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-md"
    >
      {toast.kind === "error" ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden /> : <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />}
      <p className="min-w-0 wrap-anywhere">{toast.text}</p>
      {undo && (
        <Button
          variant="ghost"
          size="sm"
          className="-my-1 -mr-2 shrink-0"
          onClick={() => {
            onDismiss(key);
            undo();
          }}
        >
          Undo
        </Button>
      )}
    </div>
  );
}
