"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";

const MINUTE = 60_000;
/** An answer that says "due now" must not make a loop. */
const SHORTEST_WAIT = 60 * MINUTE;
const WAIT_AFTER_FAILURE = 5 * MINUTE;

/** How long to wait before asking again. `Infinity`: this browser is signed out, and the next page view says so. */
async function renew(): Promise<number> {
  try {
    const response = await fetch("/api/session/renew", { method: "POST", redirect: "manual", signal: AbortSignal.timeout(MINUTE) });
    if (response.status >= 500) return WAIT_AFTER_FAILURE;
    if (!response.ok) return Infinity;
    const { renewInMs } = (await response.json()) as { renewInMs: number };
    return Math.max(renewInMs, SHORTEST_WAIT);
  } catch {
    return WAIT_AFTER_FAILURE;
  }
}

/**
 * Keeps a person who uses the app signed in: renews the session when it is due and somebody is there, which is when a
 * page opens or the tab is looked at again. Before that it sends nothing. Pages can't do it themselves, because they
 * can't send a cookie while they render (docs/security.md, "Renewing a login").
 */
export function KeepSignedIn({ renewInMs }: { renewInMs: number }): null {
  const pathname = usePathname();
  /** What the layout said. */
  const dueAt = useRef(Infinity);
  /** What the last answer said, which a layout rendered before it can't shorten. `Infinity` while one is on its way. */
  const quietUntil = useRef(0);

  const check = useCallback(async () => {
    if (Date.now() < Math.max(dueAt.current, quietUntil.current)) return;
    quietUntil.current = Infinity;
    const wait = await renew();
    quietUntil.current = Date.now() + wait;
  }, []);

  useEffect(() => {
    dueAt.current = Date.now() + renewInMs;
  }, [renewInMs]);

  useEffect(() => {
    void check();
  }, [check, pathname, renewInMs]);

  useEffect(() => {
    const onBack = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [check]);

  return null;
}
