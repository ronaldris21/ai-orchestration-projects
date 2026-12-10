"use client";

import { useEffect, useState } from "react";

const TICK_MS = 30_000;

/** The current time, starting from the server's `initial` (so the first paint matches the HTML) and moving every 30 seconds. */
export function useNow(initial: Date): Date {
  const [now, setNow] = useState(initial);
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), TICK_MS);
    return () => clearInterval(id);
  }, []);
  return now;
}
