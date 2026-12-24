"use client";

import { useEffect, useState } from "react";

/**
 * The current time, starting from the server's `initial` (so the first paint matches the HTML). It catches up on mount and
 * then moves every `tickMs`, short enough at a zoom that the now line and a running block stay within a pixel or two.
 */
export function useNow(initial: Date, tickMs: number): Date {
  const [now, setNow] = useState(initial);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const soon = setTimeout(tick, 0);
    const id = setInterval(tick, tickMs);
    return () => {
      clearTimeout(soon);
      clearInterval(id);
    };
  }, [tickMs]);
  return now;
}
