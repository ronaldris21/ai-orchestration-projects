"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getTimerAction } from "@/app/(app)/tracker/actions";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { TIMER_CHANGED } from "./call-action";
import type { Clock } from "./use-elapsed";

/** `startedAt` is on this browser's clock, so the elapsed time ticks without the server. */
export type HeldTimer = { id: string; description: string; startedAt: number } | null;

function hold(snap: TimerSnapshot | null, clock: Clock): HeldTimer {
  if (!snap?.running) return null;
  const { id, description, startedAt } = snap.running;
  return { id, description, startedAt: Date.parse(startedAt) - Date.parse(snap.serverNow) + clock.now() };
}

type Options = {
  /** What the layout read, null when it could not. */
  initial: TimerSnapshot | null;
  pathname: string;
  /** The timer bar is on this page and owns the timer: nothing is read or shown here. */
  away: boolean;
  clock: Clock;
  /** Told each time the server says what runs: a render of the layout, or a read. */
  onAnswer: (snap: TimerSnapshot) => void;
};

/**
 * The running timer for the header, always as the server last told it: from a render of the layout, then read again on
 * each new page (a navigation doesn't render the layout), when the tab regains focus and when the browser is back
 * online. Never on an interval.
 */
export function useHeaderTimer({ initial, pathname, away, clock, onAnswer }: Options) {
  const [timer, setTimer] = useState<HeldTimer>(() => hold(initial, clock));
  const [seen, setSeen] = useState({ initial, away });
  if (seen.initial !== initial || seen.away !== away) {
    setSeen({ initial, away });
    // A newer render of the layout wins. What was read before a visit to the tracker is old: read again first.
    if (seen.initial !== initial) setTimer(hold(initial, clock));
    else if (!away) setTimer(null);
  }

  /** Counts reads and renders, so a slow read never replaces a newer answer. */
  const generation = useRef(0);
  const tell = useRef(onAnswer);
  useEffect(() => {
    tell.current = onAnswer;
  });
  useEffect(() => {
    generation.current++;
    if (initial) tell.current(initial);
  }, [initial]);

  /** False when the server could not be reached. */
  const read = useCallback(async () => {
    const mine = ++generation.current;
    try {
      const snap = await getTimerAction();
      if (snap && mine === generation.current) {
        setTimer(hold(snap, clock));
        tell.current(snap);
      }
      return true;
    } catch {
      return false;
    }
  }, [clock]);

  const readAt = useRef(initial ? pathname : null);
  useEffect(() => {
    const due = readAt.current !== pathname;
    readAt.current = pathname;
    if (due && !away) void Promise.resolve().then(read);
  }, [pathname, away, read]);

  useEffect(() => {
    if (away) return;
    const onBack = () => {
      if (document.visibilityState === "visible") void read();
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    window.addEventListener("online", onBack);
    window.addEventListener(TIMER_CHANGED, onBack);
    return () => {
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
      window.removeEventListener("online", onBack);
      window.removeEventListener(TIMER_CHANGED, onBack);
    };
  }, [away, read]);

  const drop = useCallback((id: string) => setTimer((t) => (t?.id === id ? null : t)), []);

  return { timer: away ? null : timer, drop, read };
}
