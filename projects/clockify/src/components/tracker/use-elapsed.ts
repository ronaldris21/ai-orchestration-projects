"use client";

import { useEffect, useState } from "react";

export type Clock = {
  now(): number;
  setInterval(fn: () => void, ms: number): number;
  clearInterval(id: number): void;
};

export const systemClock: Clock = {
  now: () => Date.now(),
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (id) => window.clearInterval(id),
};

const secondsSince = (origin: number, now: number) => Math.max(0, Math.floor((now - origin) / 1000));

/**
 * Whole seconds from `origin` (epoch ms on this client's clock) to now, re-read from the clock every second.
 * Elapsed time is always derived, never counted, so reloads, sleeping laptops and throttled tabs can't make it drift.
 */
export function useElapsedSeconds(origin: number | null, clock: Clock = systemClock): number {
  const [now, setNow] = useState(() => clock.now());
  const [seenOrigin, setSeenOrigin] = useState(origin);
  if (origin !== seenOrigin) {
    // A new origin (start, or a snapshot from another tab) must not show the old reading for up to a second.
    setSeenOrigin(origin);
    setNow(clock.now());
  }
  useEffect(() => {
    if (origin === null) return;
    const id = clock.setInterval(() => setNow(clock.now()), 1000);
    return () => clock.clearInterval(id);
  }, [origin, clock]);
  return origin === null ? 0 : secondsSince(origin, now);
}
