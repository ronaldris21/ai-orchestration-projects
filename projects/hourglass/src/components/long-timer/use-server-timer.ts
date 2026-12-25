"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getTimerAction } from "@/app/(app)/tracker/actions";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { TIMER_TAKEN } from "@/components/tracker/timer-running";
import type { Clock } from "@/components/tracker/use-elapsed";

/** `startedAt` is the server's instant; `serverAhead` is what to add to this browser's clock to read the server's. */
export type ServerTimer = { id: string; startedAt: number; serverAhead: number };

function hold(snap: TimerSnapshot, clock: Clock): ServerTimer | null {
  if (!snap.running) return null;
  const { id, startedAt } = snap.running;
  return { id, startedAt: Date.parse(startedAt), serverAhead: Date.parse(snap.serverNow) - clock.now() };
}

/** `held` while `next` says nothing new, so that the bar's polls don't render the notice again. */
function latest(held: ServerTimer | null, next: ServerTimer | null): ServerTimer | null {
  const same = !!held && held.id === next?.id && held.startedAt === next.startedAt && Math.abs(held.serverAhead - next.serverAhead) < 1000;
  return same ? held : next;
}

/**
 * The running timer as the timer bar has it: from the same first render, then from each snapshot the bar takes over.
 * The bar's own Start doesn't come that way, so a timer is also read once when `running` says one appeared here. Later
 * renders of the page are ignored, as the bar ignores them.
 */
export function useServerTimer(initial: TimerSnapshot, running: boolean, clock: Clock): ServerTimer | null {
  const [timer, setTimer] = useState(() => hold(initial, clock));
  const [seen, setSeen] = useState(running);
  if (seen !== running) {
    setSeen(running);
    setTimer(null); // a start or a stop in this tab makes the timer that was held old
  }
  const take = useCallback((snap: TimerSnapshot) => setTimer((held) => latest(held, hold(snap, clock))), [clock]);

  // False on appearing too, so a running timer is read once then: Back and Forward show the page as it was first
  // rendered, with the clock and the timer of that moment.
  const was = useRef(false);
  /** Starts and stops seen here: a read that was out across one may name the timer that was stopped. */
  const turn = useRef(0);
  useEffect(() => {
    if (running === was.current) return;
    was.current = running;
    const asked = ++turn.current;
    if (!running) return;
    void getTimerAction()
      .then((snap) => {
        if (snap && asked === turn.current) take(snap);
      })
      .catch(() => {}); // out of reach: the bar's next poll says
  }, [running, take]);

  useEffect(() => {
    const onTaken = (event: Event) => take((event as CustomEvent<TimerSnapshot>).detail);
    window.addEventListener(TIMER_TAKEN, onTaken);
    return () => window.removeEventListener(TIMER_TAKEN, onTaken);
  }, [take]);

  return timer;
}
