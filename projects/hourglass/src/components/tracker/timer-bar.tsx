"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { getTimerAction, startTimerAction, stopTimerAction, updateTimerAction, updateTimerStartAction } from "@/app/(app)/tracker/actions";
import { type Confirmable, fromConcernsWire } from "@/app/(app)/tracker/concerns-wire";
import type { RunningTimer, TimerActionResult, TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFormat } from "@/lib/format/provider";
import { dropUnansweredAction, type StopIntent, stopIntent, withinStopLimit } from "@/lib/stop-intent";
import { cn } from "@/lib/utils";
import { BarPickers } from "./bar-pickers";
import { BillableToggle } from "./billable-toggle";
import { call, NOTHING_SAVED, STOPPED_ELSEWHERE, TIMER_CHANGED } from "./call-action";
import { ManualEntryForm } from "./manual-entry-form";
import { ManualRunningStrip } from "./manual-running-strip";
import { ModeSwitch } from "./mode-switch";
import { applyPick, type PickChange } from "./picker-options";
import type { ProjectRef, TagRef } from "./picker-types";
import { StartEditor, type StartAnswer } from "./start-editor";
import { type Clock, systemClock, useElapsedSeconds } from "./use-elapsed";
import { useTimerRunning } from "./timer-running";
import { TimerToast } from "./timer-toast";
import { useStickyBar } from "./use-sticky-bar";
import { timerTitle, useTabTitle } from "./use-tab-title";
import { useTrackerMode } from "./use-tracker-mode";

const POLL_MS = 5_000;
const SAVE_DEBOUNCE_MS = 800;
const TOAST_MS = 5_000;

type Refs = { project: ProjectRef | null; tags: TagRef[] };
type Draft = { description: string; billable: boolean } & Refs;
type Timer = { id: string | null; description: string; billable: boolean; startedAt: number } & Refs;
type Bar = { phase: "idle"; draft: Draft } | { phase: "running"; timer: Timer };
type Toast = { kind: "error" | "info"; text: string; key: number };

const EMPTY_DRAFT: Draft = { description: "", billable: false, project: null, tags: [] };
const sameRefs = (a: Refs, b: Refs) => a.project?.id === b.project?.id && a.tags.length === b.tags.length && a.tags.every((t) => b.tags.some((o) => o.id === t.id));
const fromServer = (r: RunningTimer): Timer => ({ ...r, startedAt: Date.parse(r.startedAt) });
const hasTyped = (b: Bar) => b.phase === "idle" && !!(b.draft.description || b.draft.billable || b.draft.project || b.draft.tags.length);

/** `stopping` is a timer this browser told to stop without hearing back (see stop-intent.ts). */
type Props = { initial: TimerSnapshot; stopping?: StopIntent; timeZone: string; userId: string; clock?: Clock };

export function TimerBar({ initial, stopping, timeZone, userId, clock = systemClock }: Props) {
  const [mode, setMode] = useTrackerMode(userId);
  const manual = mode === "manual";
  const [resumeStop] = useState(() => (stopping && initial.running?.id === stopping.id && !stopIntent.isAbandoned(stopping) ? stopping : null));
  const [bar, setBar] = useState<Bar>(() =>
    initial.running && !resumeStop ? { phase: "running", timer: fromServer(initial.running) } : { phase: "idle", draft: EMPTY_DRAFT },
  );
  // False in the server's HTML: until then a click on Start or Stop would be lost.
  const ready = useSyncExternalStore(subscribeNever, () => true, () => false);
  const [serverMinusClientMs, setServerMinusClientMs] = useState(() => Date.parse(initial.serverNow) - clock.now());
  const [toast, setToast] = useState<Toast | null>(null);
  const [editingStart, setEditingStart] = useState(false);
  const router = useRouter();
  const fmt = useFormat();
  const { setRunning, release: releaseList } = useTimerRunning();

  const [pending, setPending] = useState<"start" | "stop" | null>(null);

  const barRef = useRef(bar);
  useEffect(() => {
    barRef.current = bar;
  }, [bar]);
  const inflight = useRef(0);
  const mutationGeneration = useRef(0);
  const descriptionUnsaved = useRef(false);
  const billableTouched = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  /** The stop the server hasn't confirmed: the next Start replaces that timer if it still runs. */
  const unconfirmedStop = useRef<StopIntent | null>(null);
  /** That timer is known to still run, while the bar keeps what was typed since instead of showing it. */
  const [oldStillRuns, setOldStillRuns] = useState(false);

  const notify = useCallback((kind: Toast["kind"], text: string) => setToast({ kind, text, key: Date.now() }), []);

  const track = useCallback(async <R,>(fn: () => Promise<R>): Promise<R> => {
    inflight.current++;
    mutationGeneration.current++;
    try {
      return await fn();
    } finally {
      inflight.current--;
      mutationGeneration.current++;
    }
  }, []);
  const mutate = useCallback(<T,>(fn: () => Promise<TimerActionResult<T>>) => track(() => call(fn)), [track]);
  const mutateAsking = useCallback(<T,>(fn: () => Promise<Confirmable<T>>) => track(() => call(fn)), [track]);

  const adopt = useCallback(
    (snap: TimerSnapshot) => {
      setServerMinusClientMs(Date.parse(snap.serverNow) - clock.now());
      const old = !!snap.running && snap.running.id === unconfirmedStop.current?.id;
      const keepTyped = old && hasTyped(barRef.current);
      setOldStillRuns(keepTyped);
      if (keepTyped) return;
      if (old) stopIntent.clear(); // the user sees it running again
      unconfirmedStop.current = null;
      if (!snap.running && barRef.current.phase === "running") router.refresh();
      setBar((prev) => {
        if (!snap.running) {
          // Only a timer that ended elsewhere takes its click on `$` with it: an idle draft keeps its own.
          if (prev.phase === "running") billableTouched.current = false;
          return prev.phase === "idle" ? prev : { phase: "idle", draft: EMPTY_DRAFT };
        }
        const server = fromServer(snap.running);
        if (prev.phase === "running" && prev.timer.id === server.id && descriptionUnsaved.current) {
          return { phase: "running", timer: { ...server, description: prev.timer.description } };
        }
        return { phase: "running", timer: server };
      });
    },
    [clock, router],
  );

  const refresh = useCallback(async () => {
    const seen = mutationGeneration.current;
    let snap: TimerSnapshot;
    try {
      snap = await getTimerAction();
    } catch {
      return;
    }
    if (snap && inflight.current === 0 && seen === mutationGeneration.current) adopt(snap);
  }, [adopt]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener(TIMER_CHANGED, onVisible);
    const poll = window.setInterval(onVisible, POLL_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener(TIMER_CHANGED, onVisible);
      window.clearInterval(poll);
    };
  }, [refresh]);

  const confirmedId = (): string | null => {
    const b = barRef.current;
    return b.phase === "running" ? b.timer.id : null;
  };

  const reportAndResync = (r: Extract<TimerActionResult<unknown>, { ok: false }>, onRead?: () => void) => {
    notify("error", r.code === "not_found" ? STOPPED_ELSEWHERE : r.error);
    void refresh().then(onRead);
  };

  const saveDescription = async () => {
    clearTimeout(saveTimer.current);
    const b = barRef.current;
    if (!descriptionUnsaved.current || b.phase !== "running" || !b.timer.id) return;
    descriptionUnsaved.current = false;
    const id = b.timer.id;
    const r = await mutate(() => updateTimerAction(id, { description: b.timer.description }));
    if (!r.ok) reportAndResync(r);
  };

  const start = async () => {
    const b = barRef.current;
    if (pending || b.phase !== "idle") return;
    const { project, tags } = b.draft;
    const draft = { description: b.draft.description.trim(), billable: b.draft.billable, project, tags };
    setPending("start");
    setBar({ phase: "running", timer: { id: null, ...draft, startedAt: clock.now() + serverMinusClientMs } });
    descriptionUnsaved.current = false;
    const old = unconfirmedStop.current;
    const r = await mutate(() => startTimerAction({ description: draft.description, billable: draft.billable, projectId: project?.id ?? null, tagIds: tags.map((t) => t.id) }, null, old && { id: old.id, agoMs: sincePress(old) }));
    setPending(null);
    if (!r.ok) {
      setBar((prev) => (prev.phase === "running" && prev.timer.id === null ? { phase: "idle", draft: { description: prev.timer.description, billable: prev.timer.billable, project: prev.timer.project, tags: prev.timer.tags } } : prev));
      notify("error", r.error);
      if (r.code === "conflict") void refresh();
      return;
    }
    setOldStillRuns(false);
    const serverId = r.value.running!.id;
    const server = fromServer(r.value.running!);
    const local = barRef.current.phase === "running" ? barRef.current.timer : null;
    setServerMinusClientMs(Date.parse(r.value.serverNow) - clock.now());
    const confirmed = {
      ...server,
      description: local?.description ?? server.description,
      billable: local?.billable ?? server.billable,
      project: local ? local.project : server.project,
      tags: local ? local.tags : server.tags,
    };
    barRef.current = { phase: "running", timer: confirmed };
    setBar(barRef.current);
    if (confirmed.description !== server.description) {
      descriptionUnsaved.current = true;
      void saveDescription();
    }
    const refsChanged = !sameRefs(confirmed, server);
    if (refsChanged || confirmed.billable !== server.billable) {
      const refs = refsChanged ? { projectId: confirmed.project?.id ?? null, tagIds: confirmed.tags.map((t) => t.id) } : {};
      void mutate(() => updateTimerAction(serverId, { ...refs, billable: confirmed.billable })).then((u) => !u.ok && reportAndResync(u));
    }
  };

  const sincePress = ({ clickedAt }: StopIntent) => Math.max(0, Math.round(clock.now() - clickedAt));

  // With another write of the bar's still unanswered nothing is dropped: its caller would wait for it for ever.
  const giveUp = (press: StopIntent, pressedOn: string) => {
    stopIntent.giveUp(press);
    if (inflight.current === 0) dropUnansweredAction(pressedOn);
  };

  // A first send ends the entry when it arrives. One sent `again` can be late by a whole page load, so it says when.
  const sendStop = async (press: StopIntent, { unsaved, again }: { unsaved?: string; again?: boolean }) => {
    const { id } = press;
    unconfirmedStop.current = press;
    stopIntent.set(press);
    const limit = new AbortController();
    const pressedOn = window.location.pathname;
    const r = await mutate(() =>
      withinStopLimit(limit, async () => {
        if (unsaved !== undefined) await updateTimerAction(id, { description: unsaved });
        limit.signal.throwIfAborted();
        return again ? stopTimerAction(id, sincePress(press)) : stopTimerAction(id);
      }),
    );
    if (r.ok || r.code === "not_found") {
      unconfirmedStop.current = null;
      stopIntent.clear();
    } else {
      if (limit.signal.aborted) giveUp(press, pressedOn);
      else await stopIntent.abandon(press);
      // Still the press the bar waits on: nothing was started or stopped meanwhile.
      if (barRef.current.phase === "idle" && unconfirmedStop.current === press) setOldStillRuns(true);
    }
    if (!r.ok || r.value.discarded) releaseList();
    if (r.ok) notify("info", r.value.discarded ? NOTHING_SAVED : `Saved ${fmt.duration(r.value.durationSeconds ?? 0)}.`);
    return r;
  };

  const stop = async () => {
    const b = barRef.current;
    if (pending || b.phase !== "running" || !b.timer.id) return;
    const id = b.timer.id;
    clearTimeout(saveTimer.current);
    const unsaved = descriptionUnsaved.current ? b.timer.description : undefined;
    descriptionUnsaved.current = false;
    setEditingStart(false);
    setPending("stop");
    setBar({ phase: "idle", draft: EMPTY_DRAFT });
    billableTouched.current = false;
    const r = await sendStop({ id, clickedAt: clock.now() }, { unsaved });
    setPending(null);
    if (!r.ok) reportAndResync(r, stopIntent.forgetGivenUp);
  };

  // The server rendered the bar idle for a stop it may not have: send it again. It names the timer, so it can stop
  // nothing else, and one that already got through answers not_found.
  const resumeStopOnLoad = async (press: StopIntent) => {
    const r = await sendStop(press, { again: true });
    if (!r.ok && r.code !== "not_found") reportAndResync(r, stopIntent.forgetGivenUp);
  };

  useEffect(() => {
    if (resumeStop) void Promise.resolve(resumeStop).then(resumeStopOnLoad);
    // Once per page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const editDescription = (description: string) => {
    setBar((prev) => (prev.phase === "idle" ? { ...prev, draft: { ...prev.draft, description } } : { ...prev, timer: { ...prev.timer, description } }));
    if (barRef.current.phase === "running") {
      descriptionUnsaved.current = true;
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => void saveDescription(), SAVE_DEBOUNCE_MS);
    }
  };

  const toggleBillable = async () => {
    billableTouched.current = true;
    const b = barRef.current;
    if (b.phase === "idle") {
      setBar({ phase: "idle", draft: { ...b.draft, billable: !b.draft.billable } });
      return;
    }
    const billable = !b.timer.billable;
    setBar({ phase: "running", timer: { ...b.timer, billable } });
    if (!b.timer.id) return;
    const id = b.timer.id;
    const r = await mutate(() => updateTimerAction(id, { billable }));
    if (!r.ok) reportAndResync(r);
  };

  const pickRefs = async (change: PickChange) => {
    const b = barRef.current;
    const cur = b.phase === "idle" ? b.draft : b.timer;
    // A click on `$` holds over a later pick only while the entry isn't saved; a saved one follows the server's rule.
    const unsaved = b.phase === "idle" || !b.timer.id;
    const picked = applyPick(cur, change, unsaved && billableTouched.current);
    if (!picked) return;
    barRef.current = b.phase === "idle" ? { phase: "idle", draft: { ...b.draft, ...picked.state } } : { phase: "running", timer: { ...b.timer, ...picked.state } };
    setBar(barRef.current);
    if (b.phase === "idle" || !b.timer.id) return;
    const id = b.timer.id;
    const r = await mutate(() => updateTimerAction(id, picked.patch));
    if (!r.ok) return reportAndResync(r);
    if (inflight.current > 0) return;
    const { project, tags, billable } = r.value;
    setBar((prev) => (prev.phase === "running" && prev.timer.id === id ? { phase: "running", timer: { ...prev.timer, project, tags, billable } } : prev));
  };

  const saveStart = async (startedAt: Date, confirmed: boolean): Promise<StartAnswer> => {
    const id = confirmedId();
    if (!id) return null;
    const r = await mutateAsking(() => updateTimerStartAction(id, startedAt.toISOString(), confirmed));
    if (r.ok) {
      setBar((prev) => (prev.phase === "running" && prev.timer.id === id ? { phase: "running", timer: { ...prev.timer, startedAt: fromServer(r.value).startedAt } } : prev));
      return null;
    }
    if (r.code === "confirm") return { concerns: fromConcernsWire(r.concerns) };
    if (r.field === "startAt") return { error: r.error };
    reportAndResync(r);
    return null;
  };

  const running = bar.phase === "running" ? bar.timer : null;
  const elapsed = useElapsedSeconds(running ? running.startedAt - serverMinusClientMs : null, clock);
  const isRunning = !!running?.id; // a Start the server may still refuse is not a running timer to the list
  useEffect(() => setRunning(isRunning), [isRunning, setRunning]);
  const { description, billable, project, tags } = bar.phase === "running" ? bar.timer : bar.draft;

  // Typed into the server's HTML before React was listening: React would overwrite it on its next render.
  useLayoutEffect(() => {
    const typed = inputRef.current?.value;
    if (typed !== undefined && typed !== description) editDescription(typed);
    // Once, at hydration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useTabTitle(running ? timerTitle(fmt.durationExact(elapsed), running.description) : null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [toast]);

  const stickyRef = useStickyBar();

  return (
    <section ref={stickyRef} aria-label="Timer" aria-busy={pending !== null} data-testid="timer-bar" data-state={bar.phase} className="sticky top-0 z-20 -mx-1 -my-2 bg-background px-1 py-2 [&~*_*]:scroll-mt-(--sticky-bar)">
      <div className="@container relative">
        <div className={cn("flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2 shadow-xs", manual ? "@[980px]:h-16 @[980px]:flex-nowrap @[980px]:px-3" : "@[640px]:h-16 @[640px]:flex-nowrap @[640px]:px-3")}>
          {manual ? (
            <ManualEntryForm timeZone={timeZone} notify={notify} />
          ) : (
            <>
              <Input
                ref={inputRef}
                type="text"
                autoComplete="off" // a value the browser restored would pass for typed text
                aria-label="Description"
                placeholder="What are you working on?"
                value={description}
                onChange={(e) => editDescription(e.target.value)}
                onBlur={() => void saveDescription()}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  if (bar.phase === "idle") void start();
                  else void saveDescription();
                }}
                className="h-10 min-w-60 flex-1 basis-full @[640px]:w-auto @[640px]:basis-auto"
              />
              <BarPickers project={project} tags={tags} onProject={(p) => void pickRefs({ project: p })} onTags={(t) => void pickRefs({ tags: t })} />
              <BillableToggle billable={billable} onToggle={() => void toggleBillable()} />
              <div className="mx-1 hidden h-8 w-px bg-border @[640px]:block" />
              <div>
                {running ? (
                  <button
                    type="button"
                    data-testid="timer-elapsed"
                    aria-label={`Elapsed ${fmt.durationExact(elapsed)}. Edit start time`}
                    aria-expanded={editingStart}
                    disabled={!running.id}
                    onClick={() => setEditingStart((v) => !v)}
                    className="h-10 min-w-20 rounded-md px-2 @[640px]:min-w-28 text-right text-xl font-semibold tabular-nums outline-none transition-colors duration-(--duration-fast) hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed"
                    suppressHydrationWarning
                  >
                    {fmt.durationExact(elapsed)}
                  </button>
                ) : (
                  <span data-testid="timer-elapsed" className="inline-block h-10 min-w-20 px-2 @[640px]:min-w-28 text-right text-xl leading-10 font-semibold tabular-nums text-muted-foreground">
                    {fmt.durationExact(0)}
                  </span>
                )}
              </div>
              {running ? (
                <Button size="lg" pending={pending !== null} disabled={!ready || !running.id} onClick={() => void stop()} className="flex-1 @[640px]:w-24 @[640px]:flex-none">
                  <span aria-hidden className="size-2 rounded-full bg-primary-foreground" />
                  Stop
                </Button>
              ) : (
                <Button size="lg" pending={pending !== null} disabled={!ready} onClick={() => void start()} className="flex-1 @[640px]:w-24 @[640px]:flex-none">
                  Start
                </Button>
              )}
            </>
          )}
          <ModeSwitch mode={mode} onChange={setMode} />
        </div>
        {running && editingStart && !manual && (
          <StartEditor
            startedAt={running.startedAt}
            timeZone={timeZone}
            serverNow={() => clock.now() + serverMinusClientMs}
            onSave={saveStart}
            onClose={() => setEditingStart(false)}
          />
        )}
      </div>
      {oldStillRuns && (
        <p role="alert" data-testid="timer-still-running" className="mt-2 rounded-lg border border-destructive bg-card px-3 py-2 text-sm">
          Your previous timer is still running: the Stop didn&apos;t get through. Start replaces it.
        </p>
      )}
      {manual && running && <ManualRunningStrip elapsed={elapsed} pending={pending !== null} canStop={!!running.id} onStop={() => void stop()} />}
      {toast && <TimerToast key={toast.key} kind={toast.kind} text={toast.text} />}
    </section>
  );
}

const subscribeNever = () => () => {};
