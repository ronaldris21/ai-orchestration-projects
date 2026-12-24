import { ArrowDown, ArrowUp } from "lucide-react";
import Link from "next/link";
import type { OffScreen } from "@/lib/calendar/viewport";

const CUE =
  "absolute left-1/2 z-30 flex h-6 -translate-x-1/2 items-center gap-1 rounded-full border border-input bg-popover px-3 text-xs font-medium whitespace-nowrap text-popover-foreground shadow-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-safe:animate-in motion-safe:fade-in-0";

/** Says there are entries above or below what is on screen, and goes to the nearest. */
export function OffScreenCues({ off, onGo }: { off: OffScreen; onGo: (minute: number) => void }) {
  return (
    <>
      {off.above > 0 && (
        <button type="button" data-testid="calendar-cue-above" className={`${CUE} top-16`} onClick={() => onGo(off.nextAbove)}>
          <ArrowUp className="size-3" aria-hidden />
          {off.above} earlier
        </button>
      )}
      {off.below > 0 && (
        <button type="button" data-testid="calendar-cue-below" className={`${CUE} bottom-2`} onClick={() => onGo(off.nextBelow)}>
          <ArrowDown className="size-3" aria-hidden />
          {off.below} later
        </button>
      )}
    </>
  );
}

/** Laid over an empty grid, so nothing moves when entries appear. */
export function EmptyOverlay({ view }: { view: string }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-1/3 z-30 flex justify-center px-4">
      <p data-testid="calendar-empty" role="status" className="pointer-events-auto rounded-lg border bg-popover px-4 py-3 text-center text-sm text-muted-foreground shadow-md">
        No time tracked this {view}.{" "}
        <Link href="/tracker" className="inline-block min-h-6 rounded-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Track time
        </Link>
      </p>
    </div>
  );
}
