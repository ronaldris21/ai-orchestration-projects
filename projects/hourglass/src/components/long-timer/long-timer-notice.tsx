"use client";

import { Clock as ClockIcon, X } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { useTimerRunning } from "@/components/tracker/timer-running";
import { type Clock, systemClock } from "@/components/tracker/use-elapsed";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import { cn } from "@/lib/utils";
import { dismiss, isDismissed, subscribeDismissed } from "./dismissed";
import { LONG_TIMER_SECONDS, longTimerMinutes } from "./threshold";
import { type ServerTimer, useServerTimer } from "./use-server-timer";

/** Checks the clock each second, and renders again only when the answer changes: once a minute, and only when long. */
function useLongMinutes(timer: ServerTimer | null, clock: Clock): number | null {
  const subscribe = useCallback(
    (tick: () => void) => {
      if (!timer) return () => {};
      const id = clock.setInterval(tick, 1000);
      return () => clock.clearInterval(id);
    },
    [timer, clock],
  );
  const minutes = () => (timer ? longTimerMinutes(Math.floor((clock.now() + timer.serverAhead - timer.startedAt) / 1000)) : null);
  return useSyncExternalStore(subscribe, minutes, () => null);
}

type LongTimer = { id: string; minutes: number; startedAt: Date; now: Date };

/** False until the empty status is in the page: a status that arrives with its text in it may not be announced. */
function useSettled() {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSettled(true), 0);
    return () => clearTimeout(id);
  }, []);
  return settled;
}

/** The running timer while it is long and this browser hasn't dismissed its notice, else null. */
function useLongTimer(initial: TimerSnapshot, clock: Clock): LongTimer | null {
  const settled = useSettled();
  const { running } = useTimerRunning();
  const timer = useServerTimer(initial, running, clock);
  const minutes = useLongMinutes(timer, clock);
  // True on the server, which can't know what this browser dismissed.
  const dismissed = useSyncExternalStore(subscribeDismissed, () => !!timer && isDismissed(timer.id), () => true);
  if (!settled || !running || dismissed || !timer || minutes === null) return null;
  return { id: timer.id, minutes, startedAt: new Date(timer.startedAt), now: new Date(clock.now() + timer.serverAhead) };
}

type Props = { initial: TimerSnapshot; clock?: Clock };

/** Under the timer bar, so it never moves the bar: says that the running timer has run very long (CLK-404). */
export function LongTimerNotice({ initial, clock = systemClock }: Props) {
  const long = useLongTimer(initial, clock);

  // Always in the page, so that the status is there before there is something to announce. Empty, it takes no room.
  return (
    <div data-testid="long-timer" className={cn(long ? "flex items-start gap-3 rounded-lg border bg-card py-2 pr-2 pl-3 text-sm shadow-xs" : "absolute")}>
      {long && <ClockIcon className="mt-2 size-4 shrink-0 text-warning" aria-hidden />}
      <div className="min-w-0 flex-1 self-center">
        <p role="status" className="font-medium">
          {long && `Your timer has been running for more than ${LONG_TIMER_SECONDS / 3600} hours.`}
        </p>
        {long && <Details {...long} />}
      </div>
      {long && (
        <Button variant="ghost" size="icon" className="shrink-0" aria-label="Dismiss" onClick={() => dismiss(long.id)}>
          <X />
        </Button>
      )}
    </div>
  );
}

function Details({ minutes, startedAt, now }: LongTimer) {
  const fmt = useFormat();
  const day = fmt.dayLabel(startedAt, now);
  const when = day === "Today" || day === "Yesterday" ? day.toLowerCase() : `on ${day}`;
  return (
    <p data-testid="long-timer-details" className="text-muted-foreground tabular-nums">
      Running {Math.floor(minutes / 60)} h {minutes % 60} min, since <span data-testid="long-timer-since">{fmt.time(startedAt)}</span> {when}. Stop it, or edit its start time.
    </p>
  );
}
