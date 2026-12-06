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

const secondsSince = (clientStartMs: number, now: number) => Math.max(0, Math.floor((now - clientStartMs) / 1000));

export function useElapsedSeconds(clientStartMs: number | null, clock: Clock = systemClock): number {
  const [now, setNow] = useState(() => clock.now());
  const [seenStartMs, setSeenStartMs] = useState(clientStartMs);
  if (clientStartMs !== seenStartMs) {
    setSeenStartMs(clientStartMs);
    setNow(clock.now());
  }
  useEffect(() => {
    if (clientStartMs === null) return;
    const id = clock.setInterval(() => setNow(clock.now()), 1000);
    return () => clock.clearInterval(id);
  }, [clientStartMs, clock]);
  return clientStartMs === null ? 0 : secondsSince(clientStartMs, now);
}
