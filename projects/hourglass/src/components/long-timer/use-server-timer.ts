"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getTimerAction } from "@/app/(app)/tracker/actions";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { TIMER_CHANGED } from "@/components/tracker/call-action";
import type { Clock } from "@/components/tracker/use-elapsed";

/** `startedAt` is the server's instant; `serverAhead` is what to add to this browser's clock to read the server's. */
export type ServerTimer = { id: string; startedAt: number; serverAhead: number };

function hold(snap: TimerSnapshot, clock: Clock): ServerTimer | null {
  if (!snap.running) return null;
  const { id, startedAt } = snap.running;
  return { id, startedAt: Date.parse(startedAt), serverAhead: Date.parse(snap.serverNow) - clock.now() };
}

/**
 * The running timer as the server last told it: from the page's render, then read again on appearing, when `running`
 * says a timer started here, on TIMER_CHANGED and when the tab comes back. Never on an interval: the timer bar polls,
 * this doesn't.
 */
export function useServerTimer(initial: TimerSnapshot, running: boolean, clock: Clock): ServerTimer | null {
  const [timer, setTimer] = useState(() => hold(initial, clock));
  const [seen, setSeen] = useState({ initial, running });
  if (seen.initial !== initial || seen.running !== running) {
    setSeen({ initial, running });
    // A newer render wins. A start or a stop in this tab makes what was held old.
    setTimer(seen.initial !== initial ? hold(initial, clock) : null);
  }

  /** A slow read never replaces a newer answer, one from a newer render included. */
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
  }, [initial, running]);
  const read = useCallback(async () => {
    const mine = ++generation.current;
    const snap = await getTimerAction().catch(() => null); // out of reach: the next event reads again
    if (snap && mine === generation.current) setTimer(hold(snap, clock));
  }, [clock]);

  // False on appearing too, so a running timer is read once then: Back and Forward show the page as it was first
  // rendered, with the clock and the timer of that moment.
  const was = useRef(false);
  useEffect(() => {
    const started = running && !was.current;
    was.current = running;
    if (started) void read();
  }, [running, read]);

  useEffect(() => {
    const onBack = () => void (document.visibilityState === "visible" && read());
    const listening = new AbortController();
    // `visibilitychange` is the document's and bubbles to the window.
    for (const event of ["focus", "visibilitychange", TIMER_CHANGED]) window.addEventListener(event, onBack, { signal: listening.signal });
    return () => listening.abort();
  }, [read]);

  return timer;
}
