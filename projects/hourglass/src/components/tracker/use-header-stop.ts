"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { stopTimerAction } from "@/app/(app)/tracker/actions";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { dropUnansweredAction, type StopIntent, stopIntent, withinStopLimit } from "@/lib/stop-intent";
import { call, NETWORK_ERROR, NOTHING_SAVED, STOPPED_ELSEWHERE } from "./call-action";
import type { Clock } from "./use-elapsed";

const NOTICE_MS = 5_000;
const DID_NOT_STOP = "Couldn't reach the server: the Stop didn't get through and your timer is still running.";

/** `about` is the timer a failure is about: it is not said once another timer, or none, is shown. */
type Notice = { kind: "error" | "info"; text: string; about?: string };
type Options = {
  /** A press the last page load left on its way: sent again. */
  resume: StopIntent | null;
  drop: (id: string) => void;
  read: () => Promise<TimerSnapshot | null>;
  clock: Clock;
  shown: string | undefined;
};

/** Stop from the header. A press is over once its send settles or runs out of time: see stop-intent.ts. */
export function useHeaderStop({ resume, drop, read, clock, shown }: Options) {
  const router = useRouter();
  const [pending, setPending] = useState(resume !== null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const send = async (press: StopIntent, again: boolean) => {
    stopIntent.set(press);
    setPending(true);
    setNotice(null);
    const limit = new AbortController();
    const pressedOn = window.location.pathname;
    const r = await call(() => withinStopLimit(limit, () => (again ? stopTimerAction(press.id, Math.max(0, Math.round(clock.now() - press.clickedAt))) : stopTimerAction(press.id))));
    if (r.ok || r.code === "not_found") {
      stopIntent.clear();
      drop(press.id);
      router.refresh();
      setNotice(stopNotice(r, again));
      setPending(false);
      return;
    }
    if (limit.signal.aborted) {
      stopIntent.giveUp(press);
      dropUnansweredAction(pressedOn);
    } else await stopIntent.abandon(press);
    setPending(false);
    setNotice({ kind: "error", text: r.error === NETWORK_ERROR ? DID_NOT_STOP : r.error, about: press.id });
    // Only the answer may have been lost.
    const seen = await read();
    stopIntent.forgetGivenUp();
    if (seen && seen.running?.id !== press.id) {
      setNotice(null);
      router.refresh();
    }
  };

  useEffect(() => {
    if (resume) void Promise.resolve().then(() => send(resume, true));
    // Once per page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(t);
  }, [notice]);

  const stop = (id: string) => void send({ id, clickedAt: clock.now() }, false);

  return { pending, notice: notice?.about && notice.about !== shown ? null : notice, stop };
}

/** What to say after an answered stop. One sent again that finds nothing running already got through the first time. */
function stopNotice(r: Awaited<ReturnType<typeof stopTimerAction>>, again: boolean): Notice | null {
  if (r.ok) return r.value.discarded ? { kind: "info", text: NOTHING_SAVED } : null;
  return again ? null : { kind: "error", text: STOPPED_ELSEWHERE };
}
