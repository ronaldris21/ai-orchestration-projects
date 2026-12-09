"use client";

import { CircleAlert, CircleCheck } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export type ClientToastData = {
  key: number;
  kind: "info" | "error";
  text: string;
  undo?: () => void;
  link?: { href: string; label: string };
};

const SHORT_MS = 6000;
const ACTION_MS = 10000;

/** Bottom-right notice for the Clients page: a sentence plus, optionally, an Undo button or a link. */
export function ClientToast({ toast, onDismiss }: { toast: ClientToastData; onDismiss: () => void }) {
  const ms = toast.undo || toast.link ? ACTION_MS : SHORT_MS;
  useEffect(() => {
    const t = setTimeout(onDismiss, ms);
    return () => clearTimeout(t);
  }, [toast.key, ms, onDismiss]);

  return (
    <div
      key={toast.key}
      role={toast.kind === "error" ? "alert" : "status"}
      data-testid="client-toast"
      className="fixed right-4 bottom-4 z-50 flex max-w-sm items-start gap-3 rounded-lg border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-md"
    >
      {toast.kind === "error" ? (
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      ) : (
        <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
      )}
      <div className="flex flex-col items-start gap-1">
        <p>{toast.text}</p>
        {toast.link && (
          <Link href={toast.link.href} className="font-medium underline underline-offset-4 hover:text-primary">
            {toast.link.label}
          </Link>
        )}
      </div>
      {toast.undo && (
        <Button variant="ghost" size="sm" className="-my-1 -mr-2 shrink-0" onClick={toast.undo}>
          Undo
        </Button>
      )}
    </div>
  );
}
