"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { getTimerAction, startTimerAction, updateTimerAction, updateTimerStartAction } from "@/app/(app)/tracker/actions";
import { type Confirmable, fromConcernsWire } from "@/app/(app)/tracker/concerns-wire";
import type { RunningTimer, TimerActionResult, TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFormat } from "@/lib/format/provider";
import { msSincePress, type StopIntent, stopIntent } from "@/lib/stop-intent";
import { cn } from "@/lib/utils";
import { BarPickers } from "./bar-pickers";
import { BillableToggle } from "./billable-toggle";
import { announceTimerChange, call, NOTHING_SAVED, STOPPED_ELSEWHERE, TIMER_CHANGED } from "./call-action";
import { ManualEntryForm } from "./manual-entry-form";
import { ManualRunningStrip } from "./manual-running-strip";
import { ModeSwitch } from "./mode-switch";
import { applyPick, tagChange, type PickChange } from "./picker-options";
import type { ProjectRef, TagRef } from "./picker-types";
import { NO_ANSWER, noteServerClock, timerEdit } from "./send-stop";
import { StartEditor, type StartAnswer } from "./start-editor";
import { stopAndCheck } from "./stop-and-check";
import { type Clock, systemClock, useElapsedSeconds } from "./use-elapsed";
import { tellTimerTaken, useTimerRunning } from "./timer-running";
import { TimerToast } from "./timer-toast";
import { UnsavedDescriptionNote, unwritten, useUnsavedDescription } from "./unsaved-description";
import { useStickyBar } from "./use-sticky-bar";
import { useStillRuns } from "./use-still-runs";
import { timerTitle, useTabTitle } from "./use-tab-title";
import { useTrackerMode } from "./use-tracker-mode";

const POLL_MS = 30_000;
const SAVE_DEBOUNCE_MS = 800;
const TOAST_MS = 5_000;
const EDIT_CAME_TOO_LATE = "Your last change wasn't saved: the timer had already stopped. Edit the entry in the list.";

type Refs = { project: ProjectRef | null; tags: TagRef[] };
type Refused = Extract<TimerActionResult<unknown>, { ok: false }>;
type Draft = { description: string; billable: boolean } & Refs;
type Timer = { id: string | null; description: string; billable: boolean; startedAt: number } & Refs;
type Bar = { phase: "idle"; draft: Draft } | { phase: "running"; timer: Timer };
/** `about` is the timer that "may still be running": it is not said once that timer is known to be gone. */
type Toast = { kind: "error" | "info"; text: string; key: number; about?: string };

const EMPTY_DRAFT: Draft = { description: "", billable: false, project: null, tags: [] };
const sameRefs = (a: Refs, b: Refs) => a.project?.id === b.project?.id && a.tags.length === b.tags.length && a.tags.every((t) => b.tags.some((o) => o.id === t.id));
const fromServer = (r: RunningTimer): Timer => ({ ...r, startedAt: Date.parse(r.startedAt) });
const hasTyped = (b: Bar) => b.phase === "idle" && !!(b.draft.description || b.draft.billable || b.draft.project || b.draft.tags.length);

/** The server's renders of the page that a bar has had. */
const hadRenders = new WeakSet<TimerSnapshot>();

/** `stopping` is a timer this browser told to stop without hearing back (see stop-intent.ts). */
type Props = { initial: TimerSnapshot; stopping?: StopIntent; timeZone: string; userId: string; clock?: Clock };

export function TimerBar({ initial, stopping, timeZone, userId, clock = systemClock }: Props) {
  const [mode, setMode] = useTrackerMode(userId);
  const manual = mode === "manual";
  // A bar that appears with a render one already had shows a page the router kept (Back, Forward): it is old.
  const [kept] = useState(() => hadRenders.has(initial));
  useEffect(() => void hadRenders.add(initial), [initial]);
  const [resumeStop] = useState(() => (stopping && initial.running?.id === stopping.id && !stopIntent.isAbandoned(stopping) ? stopping : null));
  const [bar, setBar] = useState<Bar>(() =>
    initial.running && !resumeStop ? { phase: "running", timer: fromServer(initial.running) } : { phase: "idle", draft: EMPTY_DRAFT },
  );
  // False in the server's HTML: until then a click on Start or Stop would be lost.
  const ready = useSyncExternalStore(subscribeNever, () => true, () => false);
  const [serverMinusClientMs, setServerMinusClientMs] = useState(() => {
    noteServerClock(initial.serverNow, clock);
    return Date.parse(initial.serverNow) - clock.now();
  });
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
  /** A read was answered while an edit was on its way, so its answer was not taken: it may be from before the edit. */
  const missedRead = useRef(false);
  const descriptionUnsaved = useRef(false);
  const descriptionsOnTheirWay = useRef(0);
  const [unsaved, unsavedSaid] = useUnsavedDescription();
  const sendNow = useRef<() => Promise<void>>(async () => {});
  const billableTouched = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  /** The stop the server hasn't confirmed: the next Start replaces that timer if it still runs. */
  const unconfirmedStop = useRef<StopIntent | null>(null);
  /** What to say of that timer when a read finds it: "maybe" says there was no answer, false of a stop that was refused. */
  const foundAgain = useRef<"maybe" | "yes">("maybe");
  /** The last timer Stop was pressed on here: an edit of it that finds it stopped came too late. */
  const pressedOn = useRef<string | null>(null);
  /** That timer still runs, or may when nobody answered, while the bar keeps what was typed since instead of showing it. */
  const [oldStillRuns, setOldStillRuns] = useState<"maybe" | "yes" | null>(null);
  const elsewhere = useStillRuns(bar.phase === "running" ? bar.timer.id : null, initial);
  const { found: foundHere } = elsewhere;
  /** The running timer as the server last had it, for an edit it refuses without saying more. */
  const saved = useRef<Timer | null>(initial.running && fromServer(initial.running));

  const notify = useCallback((kind: Toast["kind"], text: string, about?: string) => setToast({ kind, text, key: Date.now(), about }), []);

  /** Reads again what was missed once no edit is on its way, for what else shows the timer: the next poll is up to 30 s off. */
  const readMissed = useCallback(() => {
    if (!missedRead.current || inflight.current > 0) return;
    missedRead.current = false;
    announceTimerChange();
  }, []);

  const track = useCallback(async <R,>(fn: () => Promise<R>): Promise<R> => {
    inflight.current++;
    mutationGeneration.current++;
    try {
      return await fn();
    } finally {
      inflight.current--;
      mutationGeneration.current++;
      readMissed();
    }
  }, [readMissed]);
  const mutate = useCallback(<T,>(fn: () => Promise<TimerActionResult<T>>) => track(() => timerEdit(call(fn))), [track]);
  const mutateAsking = useCallback(<T,>(fn: () => Promise<Confirmable<T>>) => track(() => timerEdit(call(fn))), [track]);

  /** What a read means for a description that is typed and not saved. */
  const settleDescription = useCallback((running: RunningTimer | null) => {
    const shown = barRef.current;
    if (shown.phase !== "running" || !shown.timer.id || !descriptionUnsaved.current) return;
    const { id, description } = shown.timer;
    if (running?.id !== id) {
      descriptionUnsaved.current = false; // its timer has ended, here or elsewhere
      return unsaved.drop({ text: description, sure: true });
    }
    const next = unsaved.heard(running.description, description);
    if (next === "saved") descriptionUnsaved.current = false;
    if (next === "send") void sendNow.current();
  }, [unsaved]);

  const adopt = useCallback(
    (snap: TimerSnapshot) => {
      noteServerClock(snap.serverNow, clock);
      setServerMinusClientMs(Date.parse(snap.serverNow) - clock.now());
      const waitedOn = unconfirmedStop.current;
      const old = !!waitedOn && snap.running?.id === waitedOn.id;
      const keepTyped = old && hasTyped(barRef.current);
      setOldStillRuns(keepTyped ? foundAgain.current : null);
      foundHere(snap.running);
      if (keepTyped) return;
      tellTimerTaken(snap);
      if (old) stopIntent.clear(waitedOn); // the user sees it running again
      unconfirmedStop.current = null;
      saved.current = snap.running && fromServer(snap.running);
      if (!snap.running && barRef.current.phase === "running") router.refresh();
      const typedKept = descriptionUnsaved.current; // before a resend takes the mark off
      settleDescription(snap.running);
      setBar((prev) => {
        if (!snap.running) {
          // Only a timer that ended elsewhere takes its click on `$` with it: an idle draft keeps its own.
          if (prev.phase === "running") billableTouched.current = false;
          return prev.phase === "idle" ? prev : { phase: "idle", draft: EMPTY_DRAFT };
        }
        const server = fromServer(snap.running);
        if (prev.phase === "running" && prev.timer.id === server.id && typedKept) {
          return { phase: "running", timer: { ...server, description: prev.timer.description } };
        }
        return { phase: "running", timer: server };
      });
    },
    [clock, router, foundHere, settleDescription],
  );

  /** What the bar took from the server, or null. */
  const refresh = useCallback(async (): Promise<TimerSnapshot | null> => {
    const seen = mutationGeneration.current;
    let snap: TimerSnapshot;
    try {
      snap = await getTimerAction();
    } catch {
      return null;
    }
    if (!snap) return null;
    if (inflight.current > 0 || seen !== mutationGeneration.current) {
      missedRead.current = true;
      readMissed();
      return null;
    }
    adopt(snap);
    return snap;
  }, [adopt, readMissed]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("online", onVisible);
    window.addEventListener(TIMER_CHANGED, onVisible);
    const poll = window.setInterval(onVisible, POLL_MS);
    if (kept) onVisible();
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("online", onVisible);
      window.removeEventListener(TIMER_CHANGED, onVisible);
      window.clearInterval(poll);
    };
  }, [refresh, kept]);

  const confirmedId = (): string | null => {
    const b = barRef.current;
    return b.phase === "running" ? b.timer.id : null;
  };

  const updateTimer = async (id: string, patch: Parameters<typeof updateTimerAction>[1]) => {
    const r = await mutate(() => updateTimerAction(id, patch));
    if (r.ok) saved.current = fromServer(r.value);
    return r;
  };

  /** `timer` with what the server last had, except for its description. */
  const asSaved = (timer: Timer): Timer => {
    if (saved.current?.id !== timer.id) return timer;
    const { billable, project, tags } = saved.current;
    return { ...timer, billable, project, tags };
  };

  /** Refused over the workspace: the bar goes back to what was saved, without a read, but keeps a typed description. */
  const restore = (id: string) => {
    const b = barRef.current;
    if (b.phase !== "running" || b.timer.id !== id || saved.current?.id !== id) return;
    if (b.timer.description !== saved.current.description) descriptionUnsaved.current = true;
    barRef.current = { phase: "running", timer: asSaved(b.timer) };
    setBar(barRef.current);
  };

  const reportAndResync = (r: Refused, edited: string) => {
    if (r.code === "other_workspace") {
      restore(edited);
      return notify("error", r.error);
    }
    const gone = edited === pressedOn.current ? EDIT_CAME_TOO_LATE : STOPPED_ELSEWHERE;
    notify("error", r.code === "not_found" ? gone : r.error);
    void refresh();
  };

  /** A save that failed leaves the text typed and unsaved, unless a Stop has taken the timer over. */
  const descriptionFailed = (id: string, r: Refused) => {
    const b = barRef.current;
    if (b.phase !== "running" || b.timer.id !== id) {
      // A Stop pressed meanwhile answers for this text itself.
      if (pressedOn.current !== id || (r.code !== "not_found" && r.description === undefined)) reportAndResync(r, id);
      return;
    }
    if (descriptionsOnTheirWay.current > 0) return; // a newer text is on its way, and its answer says what is unsaved
    descriptionUnsaved.current = r.code !== "not_found";
    if (r.code === "not_found") unsaved.drop({ text: b.timer.description, sure: true });
    else unsaved.failed(r);
    if (r.code === "not_found" || r.code === "other_workspace") reportAndResync(r, id);
  };

  const sendDescription = async () => {
    clearTimeout(saveTimer.current);
    const b = barRef.current;
    if (!descriptionUnsaved.current || b.phase !== "running" || !b.timer.id) return;
    descriptionUnsaved.current = false;
    const { id, description } = b.timer;
    const over = unsaved.sending(description);
    descriptionsOnTheirWay.current++;
    const r = await updateTimer(id, { description, over });
    descriptionsOnTheirWay.current--;
    if (r.ok) return unsaved.saved(r.value.description);
    descriptionFailed(id, r);
  };
  useEffect(() => {
    sendNow.current = sendDescription;
  });

  // A text the person was told is over another one waits for their next edit or Enter.
  const saveDescription = async () => {
    if (unsaved.why() !== "changed") await sendDescription();
  };

  const start = async () => {
    const b = barRef.current;
    if (pending || b.phase !== "idle") return;
    const { project, tags } = b.draft;
    const draft = { description: b.draft.description.trim(), billable: b.draft.billable, project, tags };
    setPending("start");
    setBar({ phase: "running", timer: { id: null, ...draft, startedAt: clock.now() + serverMinusClientMs } });
    descriptionUnsaved.current = false;
    // This Start answers for the old timer now: a Stop still on its way for it has nothing left to say.
    const old = unconfirmedStop.current;
    unconfirmedStop.current = null;
    const r = await mutate(() => startTimerAction({ description: draft.description, billable: draft.billable, projectId: project?.id ?? null, tagIds: tags.map((t) => t.id) }, null, old && { id: old.id, agoMs: msSincePress(old, clock.now()) }));
    setPending(null);
    if (!r.ok) {
      unconfirmedStop.current = old;
      setBar((prev) => (prev.phase === "running" && prev.timer.id === null ? { phase: "idle", draft: { description: prev.timer.description, billable: prev.timer.billable, project: prev.timer.project, tags: prev.timer.tags } } : prev));
      notify("error", r.error);
      if (r.code === "conflict") void refresh();
      return;
    }
    setOldStillRuns(null);
    const serverId = r.value.running!.id;
    const server = fromServer(r.value.running!);
    saved.current = server;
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
      unsaved.began(server.description);
      descriptionUnsaved.current = true;
      void sendDescription();
    }
    const refsChanged = !sameRefs(confirmed, server);
    if (refsChanged || confirmed.billable !== server.billable) {
      const refs = refsChanged ? { projectId: confirmed.project?.id ?? null, tags: tagChange(server.tags, confirmed.tags) } : {};
      void updateTimer(serverId, { ...refs, billable: confirmed.billable }).then((u) => !u.ok && reportAndResync(u, serverId));
    }
  };

  /**
   * Shows a timer whose Stop failed again. `text`: what that Stop carried, which may not have been saved either.
   * `lost`: what went ahead of it and wasn't written.
   */
  const putBack = (press: StopIntent, timer: Timer, r: Refused, { text, lost }: { text?: string; lost: Awaited<ReturnType<typeof unwritten>> }) => {
    const refused = r.code === "other_workspace";
    pressedOn.current = null; // that Stop is over, so an edit from now on that finds the timer stopped has to say so
    if (hasTyped(barRef.current)) {
      const gone = lost ?? (text === undefined ? null : { text, sure: false });
      if (gone) unsaved.drop(gone);
      return setOldStillRuns(refused ? null : "maybe"); // what was typed since stays, and Start replaces the old timer
    }
    unconfirmedStop.current = null;
    descriptionUnsaved.current = text !== undefined || !!lost;
    if (lost) unsaved.restore(lost.held);
    if (text !== undefined) {
      unsaved.sending(text);
      unsaved.failed(r);
    }
    // An edit that was on its way at the press may have been refused as well.
    barRef.current = { phase: "running", timer: refused ? asSaved(timer) : timer };
    setBar(barRef.current);
  };

  /** Stops `timer`. One sent `again` after a reload can find that the first send got through. */
  const stopTimer = async (press: StopIntent, timer: Timer, { description, ahead, again }: { description?: string; ahead?: Parameters<typeof unwritten>[0]; again?: boolean } = {}) => {
    unconfirmedStop.current = press;
    pressedOn.current = press.id;
    elsewhere.close();
    stopIntent.set(press);
    let text = description;
    const r = await track(async () => {
      let answer = await stopAndCheck(press, clock, text);
      // A text the server refuses is no reason to leave the timer running.
      if (!answer.ok && answer.code === "invalid" && text !== undefined) {
        unsaved.drop({ text, sure: true, reason: answer.error });
        text = undefined;
        answer = await stopAndCheck(press, clock, text);
      }
      if (!answer.ok && answer.code !== "not_found") await stopIntent.abandon(press);
      return answer;
    });
    const lost = ahead ? await unwritten(ahead) : null;
    const waitedOn = unconfirmedStop.current === press; // else a Start took over the old timer
    foundAgain.current = !r.ok && r.code === "other_workspace" ? "yes" : "maybe";
    if (r.ok || r.code === "not_found") {
      if (waitedOn) unconfirmedStop.current = null;
      stopIntent.clear(press);
      if (!r.stale) router.refresh();
      if (!r.ok && text !== undefined) unsaved.drop({ text, sure: false });
      if (lost) unsaved.drop(lost);
    } else if (waitedOn) putBack(press, timer, r, { text, lost });
    if (!again) setPending(null);
    if (!r.ok || r.value.discarded) releaseList();
    if (r.ok) return notify("info", r.value.discarded ? NOTHING_SAVED : `Saved ${fmt.duration(r.value.durationSeconds ?? 0)}.`);
    if (!waitedOn) return;
    if (r.code === "other_workspace") {
      // Over a typed draft there is no Stop to press again, but there is a Start.
      if (r.stopAgain && hasTyped(barRef.current)) return setOldStillRuns("yes");
      return elsewhere.say(press.id, r.error);
    }
    if (r.code !== "not_found" || !again) notify("error", r.error, r === NO_ANSWER ? press.id : undefined);
    await refresh(); // a text that is still unsaved goes once this read finds the timer
  };

  const stop = async () => {
    const b = barRef.current;
    if (pending || b.phase !== "running" || !b.timer.id) return;
    clearTimeout(saveTimer.current);
    const { id, description } = b.timer;
    const typed = descriptionUnsaved.current || descriptionsOnTheirWay.current > 0 ? description : undefined;
    const taken = unsaved.takeForStop(typed, (text, over) => updateTimer(id, { description: text, over }));
    descriptionUnsaved.current = false;
    setEditingStart(false);
    setPending("stop");
    setBar({ phase: "idle", draft: EMPTY_DRAFT });
    billableTouched.current = false;
    await stopTimer({ id, clickedAt: clock.now() }, b.timer, { description: taken.carried, ahead: taken.ahead });
  };

  useEffect(() => {
    // The server rendered the bar idle for a stop it may not have: send it again. It names the timer, so it can stop
    // nothing else, and one that already got through answers not_found.
    if (resumeStop) void Promise.resolve().then(() => stopTimer(resumeStop, fromServer(initial.running!), { again: true }));
    // Once per page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const editDescription = (description: string) => {
    const b = barRef.current;
    if (b.phase === "running") {
      if (!descriptionUnsaved.current && descriptionsOnTheirWay.current === 0) unsaved.began(b.timer.description);
      unsaved.accept();
    }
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
    // barRef is written here, as in pickRefs: two early presses run one after the other with no render between them.
    if (b.phase === "idle") {
      barRef.current = { phase: "idle", draft: { ...b.draft, billable: !b.draft.billable } };
      setBar(barRef.current);
      return;
    }
    const billable = !b.timer.billable;
    barRef.current = { phase: "running", timer: { ...b.timer, billable } };
    setBar(barRef.current);
    if (!b.timer.id) return;
    const id = b.timer.id;
    const r = await updateTimer(id, { billable });
    if (!r.ok) reportAndResync(r, id);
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
    const r = await updateTimer(id, picked.patch);
    if (!r.ok) return reportAndResync(r, id);
    if (inflight.current > 0) return;
    const { project, tags, billable } = r.value;
    setBar((prev) => (prev.phase === "running" && prev.timer.id === id ? { phase: "running", timer: { ...prev.timer, project, tags, billable } } : prev));
  };

  const saveStart = async (startedAt: Date, confirmed: boolean, shownStart: Date): Promise<StartAnswer> => {
    const id = confirmedId();
    if (!id) return null;
    const r = await mutateAsking(() => updateTimerStartAction(id, startedAt.toISOString(), confirmed, shownStart));
    const showStart = (start: number) => {
      setBar((prev) => (prev.phase === "running" && prev.timer.id === id ? { phase: "running", timer: { ...prev.timer, startedAt: start } } : prev));
      void refresh(); // what is taken over is what else shows the timer hears
    };
    if (r.ok) {
      showStart(fromServer(r.value).startedAt);
      return null;
    }
    if (r.code === "confirm") return { concerns: fromConcernsWire(r.concerns) };
    if (r.current) {
      showStart(r.current.startAt.getTime());
      return { changedTo: r.current.startAt };
    }
    if (r.field === "startAt") return { error: r.error };
    reportAndResync(r, id);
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

  const toastHolds = !toast?.about || toast.about === running?.id || oldStillRuns;

  const stickyRef = useStickyBar();

  return (
    <section ref={stickyRef} aria-label="Timer" aria-busy={pending !== null} data-testid="timer-bar" data-state={bar.phase} className="sticky top-0 z-20 -mx-1 -my-2 bg-background px-1 py-2 [&~*_*]:scroll-mt-(--sticky-bar)">
      <div className="@container relative">
        <div className={cn("flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2 shadow-xs", manual ? "@[1100px]:h-16 @[1100px]:flex-nowrap @[1100px]:px-3" : "@[880px]:h-16 @[880px]:flex-nowrap @[880px]:px-3")}>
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
                  if (bar.phase === "idle") return void start();
                  unsaved.accept();
                  void saveDescription();
                }}
                className="h-10 min-w-60 flex-1 basis-full @[880px]:w-auto @[880px]:basis-auto"
              />
              <BarPickers project={project} tags={tags} onProject={(p) => void pickRefs({ project: p })} onTags={(t) => void pickRefs({ tags: t })} />
              {/* A press before the page is ready is kept, as typed text is (CLK-375): React replays this form's submit. */}
              {/* The microtask leaves the form's transition, which would hold the pressed look until the write is answered. */}
              <form action={() => queueMicrotask(() => void toggleBillable())} className="contents">
                <BillableToggle billable={billable} onToggle={() => void toggleBillable()} submits />
              </form>
              <div className="mx-1 hidden h-8 w-px bg-border @[880px]:block" />
              <div>
                {running ? (
                  <button
                    type="button"
                    data-testid="timer-elapsed"
                    aria-label={`Elapsed ${fmt.durationExact(elapsed)}. Edit start time`}
                    aria-expanded={editingStart}
                    disabled={!running.id}
                    onClick={() => setEditingStart((v) => !v)}
                    className="h-10 min-w-20 rounded-md px-2 @[880px]:min-w-28 text-right text-xl font-semibold tabular-nums outline-none transition-colors duration-(--duration-fast) hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed"
                    suppressHydrationWarning
                  >
                    {fmt.durationExact(elapsed)}
                  </button>
                ) : (
                  <span data-testid="timer-elapsed" className="inline-block h-10 min-w-20 px-2 @[880px]:min-w-28 text-right text-xl leading-10 font-semibold tabular-nums text-muted-foreground">
                    {fmt.durationExact(0)}
                  </span>
                )}
              </div>
              {running ? (
                <Button size="lg" pending={pending !== null} disabled={!ready || !running.id} onClick={() => void stop()} className="flex-1 @[880px]:w-24 @[880px]:flex-none">
                  <span aria-hidden className="size-2 rounded-full bg-primary-foreground" />
                  Stop
                </Button>
              ) : (
                <Button size="lg" pending={pending !== null} disabled={!ready} onClick={() => void start()} className="flex-1 @[880px]:w-24 @[880px]:flex-none">
                  Start
                </Button>
              )}
            </>
          )}
          <ModeSwitch mode={mode} onChange={setMode} />
        </div>
        {/* Inside this box so that what hangs under the manual row, the overlap question first, hangs under Stop too. */}
        {manual && running && <ManualRunningStrip elapsed={elapsed} pending={pending !== null} canStop={!!running.id} onStop={() => void stop()} />}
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
      <UnsavedDescriptionNote held={unsavedSaid.held} dropped={unsavedSaid.dropped} onDismiss={unsaved.dismiss} />
      {oldStillRuns && (
        <p role="alert" data-testid="timer-still-running" className="mt-2 rounded-lg border border-destructive bg-card px-3 py-2 text-sm">
          {oldStillRuns === "yes" ? "Your previous timer is still running." : "No answer to Stop, so your previous timer may still be running."} Start replaces it.
        </p>
      )}
      {toast && toastHolds ? (
        <TimerToast key={toast.key} kind={toast.kind} text={toast.text} />
      ) : (
        elsewhere.text && <TimerToast kind="error" text={elsewhere.text} onClose={elsewhere.close} />
      )}
    </section>
  );
}

const subscribeNever = () => () => {};
