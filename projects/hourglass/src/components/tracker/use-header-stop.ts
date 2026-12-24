"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { stopTimerAction } from "@/app/(app)/tracker/actions";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { type StopIntent, stopIntent } from "@/lib/stop-intent";
import { call, NOTHING_SAVED, STOPPED_ELSEWHERE } from "./call-action";
import type { Clock } from "./use-elapsed";

const NOTICE_MS = 5_000;
const STILL_PENDING = "Couldn't reach the server. The Stop is still pending.";
const DID_NOT_STOP = "The Stop didn't get through: your timer is still running.";

type Notice = { kind: "error" | "info"; text: string };
type Timer = { drop: (id: string) => void; read: () => Promise<boolean> };
/** A press the server hasn't answered, and whether it is on its way. */
type Kept = { press: StopIntent; sending: boolean };

/**
 * Stop from the header. A press with no answer stays kept, and looks pending, until the server tells what runs: from
 * then on what the user sees is the truth, so the press is forgotten and nothing sends it later.
 */
export function useHeaderStop({ resume, clock }: { resume: StopIntent | null; clock: Clock }) {
  const router = useRouter();
  const [pending, setPending] = useState(resume !== null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const kept = useRef<Kept | null>(null);

  const forget = useCallback(() => {
    kept.current = null;
    setPending(false);
  }, []);

  /** To be called with every answer about the running timer. */
  const answered = useCallback(
    (snap: TimerSnapshot) => {
      const k = kept.current;
      if (!k || k.sending) return;
      forget();
      stopIntent.clear();
      if (snap.running?.id === k.press.id) setNotice({ kind: "error", text: DID_NOT_STOP });
      else router.refresh();
    },
    [forget, router],
  );

  const send = async (press: StopIntent, again: boolean, { drop, read }: Timer) => {
    kept.current = { press, sending: true };
    setPending(true);
    setNotice(null);
    const r = await call(() => (again ? stopTimerAction(press.id, Math.max(0, Math.round(clock.now() - press.clickedAt))) : stopTimerAction(press.id)));
    if (r.ok || r.code === "not_found") {
      forget();
      stopIntent.clear();
      drop(press.id);
      router.refresh();
      setNotice(stopNotice(r, again));
      return;
    }
    kept.current = { press, sending: false };
    setNotice((await read()) ? stopNotice(r, again) : { kind: "error", text: STILL_PENDING });
  };

  const stop = (id: string, timer: Timer) => {
    const press = { id, clickedAt: clock.now() };
    stopIntent.set(press);
    void send(press, false, timer);
  };

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(t);
  }, [notice]);

  /** `forget` leaves the cookie: it is for the timer bar, which takes a kept press over. */
  return { pending, notice, stop, send, answered, forget };
}

/** What to say after a stop. One sent again that finds nothing running already got through the first time. */
function stopNotice(r: Awaited<ReturnType<typeof stopTimerAction>>, again: boolean): Notice | null {
  if (r.ok) return r.value.discarded ? { kind: "info", text: NOTHING_SAVED } : null;
  if (r.code !== "not_found") return { kind: "error", text: r.error };
  return again ? null : { kind: "error", text: STOPPED_ELSEWHERE };
}
