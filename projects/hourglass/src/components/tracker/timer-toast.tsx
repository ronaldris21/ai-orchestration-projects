import { CircleAlert, CircleCheck } from "lucide-react";

type Props = { kind: "error" | "info"; text: string; testId?: string };

/** The timer's message in the corner of the screen. */
export function TimerToast({ kind, text, testId = "timer-toast" }: Props) {
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      data-testid={testId}
      className="fixed right-4 bottom-4 z-50 flex max-w-sm items-start gap-3 rounded-lg border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-md"
    >
      {kind === "error" ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden /> : <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />}
      {text}
    </div>
  );
}
