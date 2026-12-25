"use client";

import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import type { TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import type { StopIntent } from "@/lib/stop-intent";
import { TimerToast } from "./timer-toast";
import { type Clock, systemClock, useElapsedSeconds } from "./use-elapsed";
import { useHeaderStop } from "./use-header-stop";
import { useHeaderTimer } from "./use-header-timer";
import { timerTitle, useTabTitle } from "./use-tab-title";

/** The page with the timer bar, which shows and stops the timer itself. */
const TRACKER = "/tracker";

/** `initial` is what the layout read, null when it could not; `stopping` as for the timer bar (see stop-intent.ts). */
type Props = { initial: TimerSnapshot | null; stopping?: StopIntent; clock?: Clock };

/** The running timer in the header of every page but the tracker, and in the tab title. */
export function HeaderTimer({ initial, stopping, clock = systemClock }: Props) {
  const pathname = usePathname();
  const away = pathname === TRACKER;
  const fmt = useFormat();
  const [resume] = useState(() => (!away && stopping && initial?.running?.id === stopping.id ? stopping : null));
  const { timer, drop, read } = useHeaderTimer({ initial, pathname, away, clock });
  const { pending, notice, stillRuns, close, stop } = useHeaderStop({ resume, drop, read, clock, shown: timer?.id, drawn: initial });
  const elapsed = useElapsedSeconds(timer?.startedAt ?? null, clock);
  const time = fmt.durationExact(elapsed);
  useTabTitle(timer ? timerTitle(time, timer.description) : null);

  return (
    <>
      {timer && <TimerChip time={time} description={timer.description} pending={pending} onStop={() => stop(timer.id)} />}
      {notice && <TimerToast kind={notice.kind} text={notice.text} testId="header-timer-notice" />}
      {stillRuns && <TimerToast kind="error" text={stillRuns} testId="header-timer-notice" onClose={close} />}
    </>
  );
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
      <span title={label} className="min-w-0 flex-1 truncate text-muted-foreground md:max-w-32 md:flex-initial lg:max-w-64">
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
