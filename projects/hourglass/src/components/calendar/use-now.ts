"use client";

import { useEffect, useState } from "react";

const TICK_MS = 30_000;

/**
 * The current time, starting from the server's `initial` (so the first paint matches the HTML), then read from the browser
 * at once and every 30 seconds: a page restored by Back still carries the `initial` of when it was first rendered.
 */
export function useNow(initial: Date): Date {
  const [now, setNow] = useState(initial);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = setTimeout(tick);
    const id = setInterval(tick, TICK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);
  return now;
}
