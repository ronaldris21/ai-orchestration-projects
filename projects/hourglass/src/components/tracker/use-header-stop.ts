"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { type StopIntent, stopIntent } from "@/lib/stop-intent";
import { NOTHING_SAVED, STOPPED_ELSEWHERE } from "./call-action";
import type { StopAnswer } from "./send-stop";
import { stopAndCheck } from "./stop-and-check";
import type { Clock } from "./use-elapsed";
import { useStillRuns } from "./use-still-runs";

const NOTICE_MS = 5_000;

/** `about` is the timer a failure is about: it is not said once another timer, or none, is shown. */
type Notice = { kind: "error" | "info"; text: string; about?: string };
type Options = {
  /** A press the last page load left on its way: sent again. */
  resume: StopIntent | null;
  drop: (id: string) => void;
  read: () => Promise<TimerSnapshot | null>;
  clock: Clock;
  /** The timer in the header now. */
  shown: string | undefined;
  /** What the layout last drew the header from. */
  drawn: TimerSnapshot | null;
};

/** Stop from the header. A press is over once its send settles, answered or not: see stop-intent.ts. */
export function useHeaderStop({ resume, drop, read, clock, shown, drawn }: Options) {
  const router = useRouter();
  const [pending, setPending] = useState(resume !== null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const { text: stillRuns, say, close } = useStillRuns(shown ?? null, drawn);

  const send = async (press: StopIntent, again: boolean) => {
    stopIntent.set(press);
    setPending(true);
    setNotice(null);
    close();
    const r = await stopAndCheck(press, clock);
    if (r.ok || r.code === "not_found") {
      stopIntent.clear(press);
      drop(press.id);
      router.refresh();
      setNotice(stopNotice(r, again));
      setPending(false);
      return;
    }
    await stopIntent.abandon(press);
    setPending(false);
    if (r.code === "other_workspace") return say(press.id, r.error);
    setNotice({ kind: "error", text: r.error, about: press.id });
    // Only the answer may have been lost.
    const seen = await read();
    if (seen && seen.running?.id !== press.id) router.refresh();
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

  return { pending, notice: notice?.about && notice.about !== shown ? null : notice, stillRuns, close, stop };
}

/** What to say after an answered stop. One sent again that finds nothing running already got through the first time. */
function stopNotice(r: StopAnswer, again: boolean): Notice | null {
  if (r.ok) return r.value.discarded ? { kind: "info", text: NOTHING_SAVED } : null;
  return again ? null : { kind: "error", text: STOPPED_ELSEWHERE };
}
