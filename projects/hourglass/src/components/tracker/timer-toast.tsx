import { CircleAlert, CircleCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";

/** `onClose` is given for a message that stays until it is closed. */
type Props = { kind: "error" | "info"; text: string; testId?: string; onClose?: () => void };

/** The timer's message in the corner of the screen. */
export function TimerToast({ kind, text, testId = "timer-toast", onClose }: Props) {
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      data-testid={testId}
      className="fixed right-4 bottom-4 z-50 flex max-w-[min(24rem,calc(100vw-2rem))] items-start gap-3 rounded-lg border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-md"
    >
      {kind === "error" ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden /> : <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />}
      {text}
      {onClose && (
        <Button variant="ghost" size="icon-sm" className="-my-1 -mr-2 shrink-0" aria-label="Dismiss" onClick={onClose}>
          <X />
        </Button>
      )}
    </div>
  );
}
