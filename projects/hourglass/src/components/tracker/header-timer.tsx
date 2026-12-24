"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { stopTimerAction } from "@/app/(app)/tracker/actions";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import { type StopIntent, stopIntent } from "@/lib/stop-intent";
import { call, NOTHING_SAVED, STOPPED_ELSEWHERE } from "./call-action";
import { TimerToast } from "./timer-toast";
import { type Clock, systemClock, useElapsedSeconds } from "./use-elapsed";
import { useHeaderTimer } from "./use-header-timer";
import { timerTitle, useTabTitle } from "./use-tab-title";

/** The page with the timer bar, which shows and stops the timer itself. */
const TRACKER = "/tracker";
const NOTICE_MS = 5_000;

type Notice = { kind: "error" | "info"; text: string };

/** `initial` is what the layout read, null when it could not; `stopping` as for the timer bar (see stop-intent.ts). */
type Props = { initial: TimerSnapshot | null; stopping?: StopIntent; clock?: Clock };

/** The running timer in the header of every page but the tracker, and in the tab title. */
export function HeaderTimer({ initial, stopping, clock = systemClock }: Props) {
  const pathname = usePathname();
  const away = pathname === TRACKER;
  const fmt = useFormat();
  const [resume] = useState(() => (!away && stopping && initial?.running?.id === stopping.id ? stopping : null));
  const { timer, drop, read } = useHeaderTimer({ initial, stoppingId: resume?.id ?? null, pathname, away, clock });
  const { pending, notice, stop } = useHeaderStop({ resume, drop, read, clock });
  const elapsed = useElapsedSeconds(timer?.startedAt ?? null, clock);
  const time = fmt.durationExact(elapsed);
  useTabTitle(timer ? timerTitle(time, timer.description) : null);

  return (
    <>
      {timer && <TimerChip time={time} description={timer.description} pending={pending} onStop={() => stop(timer.id)} />}
      {notice && <TimerToast kind={notice.kind} text={notice.text} testId="header-timer-notice" />}
    </>
  );
}

type StopOptions = { resume: StopIntent | null; drop: (id: string) => void; read: () => Promise<boolean>; clock: Clock };

/**
 * Stop, as in the timer bar: the press is kept until the server answers or the user sees the timer running again, and a
 * stop sent `again` after a reload says how long ago it was pressed.
 */
function useHeaderStop({ resume, drop, read, clock }: StopOptions) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const send = async (press: StopIntent, again: boolean) => {
    setPending(true);
    setNotice(null);
    const r = await call(() => (again ? stopTimerAction(press.id, Math.max(0, Math.round(clock.now() - press.clickedAt))) : stopTimerAction(press.id)));
    if (r.ok || r.code === "not_found") {
      stopIntent.clear();
      drop(press.id);
      router.refresh();
    } else if (await read()) stopIntent.clear();
    setPending(false);
    setNotice(stopNotice(r, again));
  };

  const stop = (id: string) => {
    const press = { id, clickedAt: clock.now() };
    stopIntent.set(press);
    void send(press, false);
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

  return { pending, notice, stop };
}

/** What to say after a stop. One sent again that finds nothing running already got through the first time. */
function stopNotice(r: Awaited<ReturnType<typeof stopTimerAction>>, again: boolean): Notice | null {
  if (r.ok) return r.value.discarded ? { kind: "info", text: NOTHING_SAVED } : null;
  if (r.code !== "not_found") return { kind: "error", text: r.error };
  return again ? null : { kind: "error", text: STOPPED_ELSEWHERE };
}

type ChipProps = { time: string; description: string; pending: boolean; onStop: () => void };

function TimerChip({ time, description, pending, onStop }: ChipProps) {
  // False in the server's HTML: until then a click on Stop would be lost.
  const ready = useSyncExternalStore(subscribeNever, () => true, () => false);
  const label = description || "(no description)";
  return (
    <div role="group" aria-label="Running timer" data-testid="header-timer" className="flex min-w-0 items-center gap-2 py-1.5 text-sm md:py-0">
      <span data-testid="header-timer-elapsed" className="font-semibold tabular-nums" suppressHydrationWarning>
        {time}
      </span>
      <span title={label} className="min-w-0 flex-1 truncate text-muted-foreground md:max-w-64 md:flex-initial">
        {label}
      </span>
      <Button size="sm" aria-label="Stop timer" pending={pending} disabled={!ready} onClick={onStop}>
        <span aria-hidden className="size-2 rounded-full bg-primary-foreground" />
        Stop
      </Button>
    </div>
  );
}

const subscribeNever = () => () => {};
