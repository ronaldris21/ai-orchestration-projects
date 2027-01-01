"use client";

import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { updateTimerAction, updateTimerStartAction } from "@/app/(app)/tracker/actions";
import { fromConcernsWire } from "@/app/(app)/tracker/concerns-wire";
import { announceTimerChange, call, NOTHING_SAVED, STOPPED_ELSEWHERE } from "@/components/tracker/call-action";
import { timerEdit } from "@/components/tracker/send-stop";
import type { StartAnswer } from "@/components/tracker/start-editor";
import { stopAndCheck } from "@/components/tracker/stop-and-check";
import { systemClock } from "@/components/tracker/use-elapsed";
import { before, type RowChange, type useEntryActions } from "@/components/tracker/use-entry-actions";
import type { useStillRuns } from "@/components/tracker/use-still-runs";
import type { CalendarEntry } from "./types";

export type RunningActions = {
  change: (entry: CalendarEntry, change: RowChange) => Promise<void>;
  saveStart: (id: string, startedAt: Date, confirmed: boolean, shownStart: Date) => Promise<StartAnswer>;
  /** True when the server stopped the timer. */
  stop: (id: string) => Promise<boolean>;
};

type Overlay = Pick<ReturnType<typeof useEntryActions>, "patch" | "notify"> & Pick<ReturnType<typeof useStillRuns>, "say" | "close">;

/**
 * The running timer's writes from the calendar, through the tracker's timer actions. An edit shows at once and is taken
 * back when refused. A stop or a refusal re-reads the page, because only the server knows where the timer ended. Not one
 * over the workspace of the page: it would replace the page, and what was typed on it.
 */
export function useRunningActions({ patch, notify, say, close }: Overlay): RunningActions {
  const router = useRouter();
  return useMemo<RunningActions>(() => {
    const fail = (r: { code: string; error: string; stale?: true }) => {
      notify({ kind: "error", text: r.code === "not_found" ? STOPPED_ELSEWHERE : r.error });
      if (r.code !== "other_workspace" && !r.stale) router.refresh();
    };
    return {
      change: async (entry, { view, server }) => {
        patch(entry.id, view);
        const r = await timerEdit(call(() => updateTimerAction(entry.id, server)));
        if (!r.ok) {
          patch(entry.id, before(entry, view));
          return fail(r);
        }
        announceTimerChange();
        // A new project may set the billable mark; an answer that agrees with what was sent must not undo a later click.
        if (r.value.billable !== (view.billable ?? entry.billable)) patch(entry.id, { billable: r.value.billable });
      },

      saveStart: async (id, startedAt, confirmed, shownStart) => {
        const r = await timerEdit(call(() => updateTimerStartAction(id, startedAt.toISOString(), confirmed, shownStart)));
        if (r.ok) {
          patch(id, { startedAt: new Date(r.value.startedAt) });
          announceTimerChange();
          return null;
        }
        if (r.code === "confirm") return { concerns: fromConcernsWire(r.concerns) };
        if (r.current) {
          patch(id, { startedAt: r.current.startAt });
          announceTimerChange();
          return { changedTo: r.current.startAt };
        }
        if (r.field === "startAt") return { error: r.error };
        fail(r);
        return null;
      },

      stop: async (id) => {
        close();
        const r = await stopAndCheck({ id, clickedAt: systemClock.now() }, systemClock);
        if (!r.ok) {
          if (r.code === "other_workspace") say(id, r.error);
          else fail(r);
          return false;
        }
        if (r.value.discarded) notify({ kind: "info", text: NOTHING_SAVED });
        router.refresh();
        return true;
      },
    };
  }, [patch, notify, say, close, router]);
}
