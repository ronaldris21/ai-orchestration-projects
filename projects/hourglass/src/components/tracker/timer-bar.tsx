"use client";

import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { getTimerAction, startTimerAction, stopTimerAction, updateTimerAction } from "@/app/(app)/tracker/actions";
import type { RunningTimer, TimerActionResult, TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { Button } from "@/components/ui/button";
import { formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import { BillableToggle } from "./billable-toggle";
import { ManualEntryForm } from "./manual-entry-form";
import { ModeSwitch } from "./mode-switch";
import { type Clock, systemClock, useElapsedSeconds } from "./use-elapsed";
import { useTrackerMode } from "./use-tracker-mode";

const POLL_MS = 5_000;
const SAVE_DEBOUNCE_MS = 800;
const TOAST_MS = 5_000;
const NETWORK_ERROR = "Couldn't reach the server. Try again.";
const STOPPED_ELSEWHERE = "This timer was already stopped, maybe in another tab.";

type Draft = { description: string; billable: boolean };
type Timer = { id: string | null; description: string; billable: boolean; startedAt: number };
type Bar = { phase: "idle"; draft: Draft } | { phase: "running"; timer: Timer };
type Toast = { kind: "error" | "info"; text: string; key: number };

const STOPPING_KEY = "hourglass:stopping";
const STOPPING_RETRY_MS = 400;
const STOPPING_GIVE_UP_MS = 15_000;

/** A stop that was in flight when the page unloaded leaves its timer id here, so the next load can wait for the server to catch up. */
const stoppingMarker = {
  read: (): { id: string; at: number } | null => {
    try {
      const v = JSON.parse(sessionStorage.getItem(STOPPING_KEY) ?? "null");
      return v && typeof v.id === "string" && typeof v.at === "number" ? v : null;
    } catch {
      return null;
    }
  },
  set: (id: string) => {
    try {
      sessionStorage.setItem(STOPPING_KEY, JSON.stringify({ id, at: Date.now() }));
    } catch {}
  },
  clear: () => {
    try {
      sessionStorage.removeItem(STOPPING_KEY);
    } catch {}
  },
};

const EMPTY_DRAFT: Draft = { description: "", billable: false };
const fromServer = (r: RunningTimer): Timer => ({ ...r, startedAt: Date.parse(r.startedAt) });

async function call<T>(fn: () => Promise<TimerActionResult<T>>): Promise<TimerActionResult<T>> {
  try {
    return (await fn()) ?? { ok: false, error: NETWORK_ERROR, code: "conflict" };
  } catch {
    return { ok: false, error: NETWORK_ERROR, code: "conflict" };
  }
}

type Props = { initial: TimerSnapshot; timeZone: string; userId: string; clock?: Clock };

export function TimerBar({ initial, timeZone, userId, clock = systemClock }: Props) {
  const [mode, setMode] = useTrackerMode(userId);
  const manual = mode === "manual";
  const [bar, setBar] = useState<Bar>(() =>
    initial.running ? { phase: "running", timer: fromServer(initial.running) } : { phase: "idle", draft: EMPTY_DRAFT },
  );
  const [serverMinusClientMs, setServerMinusClientMs] = useState(() => Date.parse(initial.serverNow) - clock.now());
  const [toast, setToast] = useState<Toast | null>(null);
  const [editingStart, setEditingStart] = useState(false);
  const router = useRouter();

  const [pending, setPending] = useState<"start" | "stop" | null>(null);

  const barRef = useRef(bar);
  useEffect(() => {
    barRef.current = bar;
  }, [bar]);
  const inflight = useRef(0);
  const mutationGeneration = useRef(0);
  const descriptionUnsaved = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((kind: Toast["kind"], text: string) => setToast({ kind, text, key: Date.now() }), []);

  const mutate = useCallback(async <T,>(fn: () => Promise<TimerActionResult<T>>) => {
    inflight.current++;
    mutationGeneration.current++;
    try {
      return await call(fn);
    } finally {
      inflight.current--;
      mutationGeneration.current++;
    }
  }, []);

  const adopt = useCallback(
    (snap: TimerSnapshot) => {
      setServerMinusClientMs(Date.parse(snap.serverNow) - clock.now());
      if (!snap.running && barRef.current.phase === "running") router.refresh();
      setBar((prev) => {
        if (!snap.running) return prev.phase === "idle" ? prev : { phase: "idle", draft: EMPTY_DRAFT };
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
    const marker = stoppingMarker.read();
    if (!marker) return;
    if (!initial.running || initial.running.id !== marker.id) return stoppingMarker.clear();
    let cancelled = false;
    void (async () => {
      while (!cancelled && Date.now() - marker.at < STOPPING_GIVE_UP_MS) {
        await new Promise((r) => setTimeout(r, STOPPING_RETRY_MS));
        let snap: TimerSnapshot;
        try {
          snap = await getTimerAction();
        } catch {
          continue;
        }
        if (cancelled || snap.running?.id === marker.id) continue;
        stoppingMarker.clear();
        if (inflight.current === 0) adopt(snap);
        router.refresh();
        return;
      }
      if (!cancelled) stoppingMarker.clear();
    })();
    return () => {
      cancelled = true;
    };
    // Runs once per page load: `initial` is the server render this load started from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    const poll = window.setInterval(onVisible, POLL_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.clearInterval(poll);
    };
  }, [refresh]);

  const confirmedId = (): string | null => {
    const b = barRef.current;
    return b.phase === "running" ? b.timer.id : null;
  };

  const reportAndResync = (r: Extract<TimerActionResult<unknown>, { ok: false }>) => {
    notify("error", r.code === "not_found" ? STOPPED_ELSEWHERE : r.error);
    void refresh();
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
    const draft = { description: b.draft.description.trim(), billable: b.draft.billable };
    setPending("start");
    setBar({ phase: "running", timer: { id: null, ...draft, startedAt: clock.now() + serverMinusClientMs } });
    descriptionUnsaved.current = false;
    const r = await mutate(() => startTimerAction(draft, null));
    setPending(null);
    if (!r.ok) {
      setBar((prev) => (prev.phase === "running" && prev.timer.id === null ? { phase: "idle", draft: { description: prev.timer.description, billable: prev.timer.billable } } : prev));
      notify("error", r.error);
      if (r.code === "conflict") void refresh();
      return;
    }
    const serverId = r.value.running!.id;
    const server = fromServer(r.value.running!);
    const local = barRef.current.phase === "running" ? barRef.current.timer : null;
    setServerMinusClientMs(Date.parse(r.value.serverNow) - clock.now());
    const confirmed = { ...server, description: local?.description ?? server.description, billable: local?.billable ?? server.billable };
    barRef.current = { phase: "running", timer: confirmed };
    setBar(barRef.current);
    if (confirmed.description !== server.description) {
      descriptionUnsaved.current = true;
      void saveDescription();
    }
    if (confirmed.billable !== server.billable) {
      void mutate(() => updateTimerAction(serverId, { billable: confirmed.billable })).then((u) => !u.ok && reportAndResync(u));
    }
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
    stoppingMarker.set(id);
    const r = await mutate(async () => {
      if (unsaved !== undefined) await updateTimerAction(id, { description: unsaved });
      return stopTimerAction(id);
    });
    setPending(null);
    // A network failure may just be this page unloading mid-request: keep the marker so the next load waits for the server.
    if (r.ok || r.code === "not_found") stoppingMarker.clear();
    if (r.ok) {
      notify("info", r.value.discarded ? "Under a second: nothing was saved." : `Saved ${formatDuration(r.value.durationSeconds ?? 0)}.`);
    } else if (r.code === "not_found" || r.code === "conflict") {
      notify("error", r.code === "not_found" ? STOPPED_ELSEWHERE : r.error);
      void refresh();
    } else {
      setBar((prev) => (prev.phase === "idle" ? { phase: "running", timer: b.timer } : prev));
      notify("error", r.error);
      void refresh();
    }
  };

  const editDescription = (description: string) => {
    setBar((prev) => (prev.phase === "idle" ? { ...prev, draft: { ...prev.draft, description } } : { ...prev, timer: { ...prev.timer, description } }));
    if (barRef.current.phase === "running") {
      descriptionUnsaved.current = true;
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => void saveDescription(), SAVE_DEBOUNCE_MS);
    }
  };

  const toggleBillable = async () => {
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

  const saveStart = async (startedAt: Date): Promise<string | null> => {
    const id = confirmedId();
    if (!id) return null;
    const r = await mutate(() => updateTimerAction(id, { startAt: startedAt.toISOString() }));
    if (r.ok) {
      setBar((prev) => (prev.phase === "running" && prev.timer.id === id ? { phase: "running", timer: { ...prev.timer, startedAt: fromServer(r.value).startedAt } } : prev));
      return null;
    }
    if (r.field === "startAt") return r.error;
    reportAndResync(r);
    return null;
  };

  const running = bar.phase === "running" ? bar.timer : null;
  const elapsed = useElapsedSeconds(running ? running.startedAt - serverMinusClientMs : null, clock);
  const { description, billable } = bar.phase === "running" ? bar.timer : bar.draft;

  useTabTitle(running ? `▶ ${formatDuration(elapsed)} · ${running.description || "(no description)"}` : null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <section aria-label="Timer" aria-busy={pending !== null} data-testid="timer-bar" data-state={bar.phase} className="relative">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-2 shadow-xs sm:h-16 sm:flex-nowrap sm:px-3">
        {manual ? (
          <ManualEntryForm timeZone={timeZone} notify={notify} />
        ) : (
          <>
            <input
              type="text"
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
              className="h-10 min-w-0 flex-1 basis-full rounded-md border border-transparent bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground hover:border-input focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:basis-auto"
            />
            {/* Project and tag pickers (CLK-14) go here. */}
            <div data-slot="timer-pickers" className="hidden sm:block" />
            <BillableToggle billable={billable} onToggle={() => void toggleBillable()} />
            <div className="mx-1 hidden h-8 w-px bg-border sm:block" />
            <div className="relative ml-auto sm:ml-0">
              {running ? (
                <button
                  type="button"
                  data-testid="timer-elapsed"
                  aria-label={`Elapsed ${formatDuration(elapsed)}. Edit start time`}
                  aria-expanded={editingStart}
                  disabled={!running.id}
                  onClick={() => setEditingStart((v) => !v)}
                  className="h-10 min-w-28 rounded-md px-2 text-right font-mono text-lg font-semibold tabular-nums hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  suppressHydrationWarning
                >
                  {formatDuration(elapsed)}
                </button>
              ) : (
                <span data-testid="timer-elapsed" className="inline-block h-10 min-w-28 px-2 text-right font-mono text-lg leading-10 font-semibold tabular-nums">
                  {formatDuration(0)}
                </span>
              )}
              {running && editingStart && (
                <StartEditor
                  startedAt={running.startedAt}
                  timeZone={timeZone}
                  serverNow={() => clock.now() + serverMinusClientMs}
                  onSave={saveStart}
                  onClose={() => setEditingStart(false)}
                />
              )}
            </div>
            {running ? (
              <Button size="lg" disabled={pending !== null || !running.id} onClick={() => void stop()} className="h-10 w-24 bg-destructive text-white uppercase hover:bg-destructive/85">
                Stop
              </Button>
            ) : (
              <Button size="lg" disabled={pending !== null} onClick={() => void start()} className="h-10 w-24 uppercase">
                Start
              </Button>
            )}
          </>
        )}
        <ModeSwitch mode={mode} onChange={setMode} />
      </div>
      {manual && running && (
        <p data-testid="timer-running-note" className="mt-2 px-1 text-sm text-muted-foreground">
          A timer is running ({formatDuration(elapsed)}). Switch to timer mode to stop it.
        </p>
      )}
      {toast && (
        <div
          key={toast.key}
          role={toast.kind === "error" ? "alert" : "status"}
          data-testid="timer-toast"
          className={cn(
            "fixed right-4 bottom-4 z-50 max-w-sm rounded-lg border px-4 py-3 text-sm shadow-lg",
            toast.kind === "error" ? "border-destructive/30 bg-background text-destructive" : "bg-foreground text-background",
          )}
        >
          {toast.text}
        </div>
      )}
    </section>
  );
}

function useTabTitle(title: string | null) {
  const original = useRef<string | null>(null);
  useEffect(() => {
    if (title === null) return;
    if (original.current === null) original.current = document.title;
    document.title = title;
  }, [title]);
  useEffect(() => {
    if (title !== null || original.current === null) return;
    document.title = original.current;
    original.current = null;
  }, [title]);
  useEffect(
    () => () => {
      if (original.current !== null) document.title = original.current;
    },
    [],
  );
}

const LOCAL_FORMAT = "yyyy-MM-dd'T'HH:mm:ss";

type StartEditorProps = {
  startedAt: number;
  timeZone: string;
  serverNow: () => number;
  onSave: (startedAt: Date) => Promise<string | null>;
  onClose: () => void;
};

function StartEditor({ startedAt, timeZone, serverNow, onSave, onClose }: StartEditorProps) {
  const [value, setValue] = useState(() => formatInTimeZone(startedAt, timeZone, LOCAL_FORMAT));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const at = value ? fromZonedTime(value, timeZone) : null;
    if (!at || Number.isNaN(at.getTime())) return setError("Enter a date and time.");
    if (at.getTime() > serverNow()) return setError("The start time can't be in the future.");
    setSaving(true);
    const problem = await onSave(at);
    setSaving(false);
    if (problem) setError(problem);
    else onClose();
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      aria-label="Edit start time"
      className="absolute top-full right-0 z-40 mt-2 flex w-72 flex-col gap-2 rounded-lg border bg-background p-3 shadow-lg"
    >
      <label htmlFor="timer-start" className="text-sm font-medium">
        Start time
      </label>
      <input
        id="timer-start"
        type="datetime-local"
        step={1}
        autoFocus
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "timer-start-error" : undefined}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        className="h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
      />
      {error && (
        <p id="timer-start-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Save
        </Button>
      </div>
    </form>
  );
}
