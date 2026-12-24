"use client";

import { useEffect, useState } from "react";

/**
 * The current time, starting from the server's `initial` (so the first paint matches the HTML), then read from the browser
 * at once and every `tickMs`: a page restored by Back still carries the `initial` of when it was first rendered. The tick
 * is short enough at a zoom that the now line and a running block stay within a pixel or two.
 */
export function useNow(initial: Date, tickMs: number): Date {
  const [now, setNow] = useState(initial);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = setTimeout(tick);
    const id = setInterval(tick, tickMs);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [tickMs]);
  return now;
}
