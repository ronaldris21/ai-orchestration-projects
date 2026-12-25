"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getTimerAction } from "@/app/(app)/tracker/actions";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { TIMER_CHANGED } from "@/components/tracker/call-action";
import type { Clock } from "@/components/tracker/use-elapsed";

/** `startedAt` is the server's instant; `serverAhead` is what to add to this browser's clock to read the server's. */
export type ServerTimer = { id: string; startedAt: number; serverAhead: number };
/** `asOf` is when the server said so, by its own clock. */
type Held = { asOf: number; timer: ServerTimer | null };

function hold(snap: TimerSnapshot, clock: Clock): Held {
  const asOf = Date.parse(snap.serverNow);
  if (!snap.running) return { asOf, timer: null };
  const { id, startedAt } = snap.running;
  return { asOf, timer: { id, startedAt: Date.parse(startedAt), serverAhead: asOf - clock.now() } };
}

/**
 * The later of what is held and what `snap` says. Neither a read nor a render can be taken for newer because it arrives
 * last: the page a Stop sends back can be shown after the read that follows the next Start.
 */
const later = (held: Held, snap: TimerSnapshot, clock: Clock) => (Date.parse(snap.serverNow) < held.asOf ? held : hold(snap, clock));

/**
 * The running timer as the server last told it: from the page's render, then read again on appearing, when `running`
 * says a timer started here, on TIMER_CHANGED and when the tab comes back. Never on an interval: the timer bar polls,
 * this doesn't.
 */
export function useServerTimer(initial: TimerSnapshot, running: boolean, clock: Clock): ServerTimer | null {
  const [held, setHeld] = useState(() => hold(initial, clock));
  const [seen, setSeen] = useState({ initial, running });
  if (seen.initial !== initial || seen.running !== running) {
    setSeen({ initial, running });
    // A start or a stop in this tab makes the timer that was held old.
    if (seen.initial !== initial) setHeld((h) => later(h, initial, clock));
    else setHeld((h) => ({ ...h, timer: null }));
  }

  /** Starts and stops seen here: a read that was out across one may name the timer that was stopped. */
  const turn = useRef(0);
  const read = useCallback(async () => {
    const asked = turn.current;
    const snap = await getTimerAction().catch(() => null); // out of reach: the next event reads again
    if (snap && asked === turn.current) setHeld((h) => later(h, snap, clock));
  }, [clock]);

  // False on appearing too, so a running timer is read once then: Back and Forward show the page as it was first
  // rendered, with the clock and the timer of that moment.
  const was = useRef(false);
  useEffect(() => {
    if (running === was.current) return;
    was.current = running;
    turn.current++;
    if (running) void read();
  }, [running, read]);

  useEffect(() => {
    const onBack = () => void (document.visibilityState === "visible" && read());
    const listening = new AbortController();
    // `visibilitychange` is the document's and bubbles to the window.
    for (const event of ["focus", "visibilitychange", TIMER_CHANGED]) window.addEventListener(event, onBack, { signal: listening.signal });
    return () => listening.abort();
  }, [read]);

  return held.timer;
}
