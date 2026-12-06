"use client";

import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { DollarSign } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getTimerAction, startTimerAction, stopTimerAction, updateTimerAction } from "@/app/(app)/tracker/actions";
import type { RunningTimer, TimerActionResult, TimerSnapshot } from "@/app/(app)/tracker/timer-types";
import { Button } from "@/components/ui/button";
import { formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import { type Clock, systemClock, useElapsedSeconds } from "./use-elapsed";

const POLL_MS = 5_000;
const SAVE_DEBOUNCE_MS = 800;
const TOAST_MS = 5_000;
const NETWORK_ERROR = "Couldn't reach the server. Try again.";
const STOPPED_ELSEWHERE = "This timer was already stopped, maybe in another tab.";

type Draft = { description: string; billable: boolean };
type Timer = { id: string | null; description: string; billable: boolean; startedAt: number };
type Bar = { phase: "idle"; draft: Draft } | { phase: "running"; timer: Timer };
type Toast = { kind: "error" | "info"; text: string; key: number };

const EMPTY_DRAFT: Draft = { description: "", billable: false };
const fromServer = (r: RunningTimer): Timer => ({ ...r, startedAt: Date.parse(r.startedAt) });

async function call<T>(fn: () => Promise<TimerActionResult<T>>): Promise<TimerActionResult<T>> {
  try {
    return (await fn()) ?? { ok: false, error: NETWORK_ERROR, code: "conflict" };
  } catch {
    return { ok: false, error: NETWORK_ERROR, code: "conflict" };
  }
}

type Props = { initial: TimerSnapshot; timeZone: string; clock?: Clock };

export function TimerBar({ initial, timeZone, clock = systemClock }: Props) {
  const [bar, setBar] = useState<Bar>(() =>
    initial.running ? { phase: "running", timer: fromServer(initial.running) } : { phase: "idle", draft: EMPTY_DRAFT },
  );
  const [serverMinusClientMs, setServerMinusClientMs] = useState(() => Date.parse(initial.serverNow) - clock.now());
  const [toast, setToast] = useState<Toast | null>(null);
  const [editingStart, setEditingStart] = useState(false);

  const barRef = useRef(bar);
  useEffect(() => {
    barRef.current = bar;
  }, [bar]);
  const inflight = useRef(0);
  const mutationGeneration = useRef(0);
  const confirmedStartId = useRef<Promise<string | null>>(Promise.resolve(null));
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
      setBar((prev) => {
        if (!snap.running) return prev.phase === "idle" ? prev : { phase: "idle", draft: EMPTY_DRAFT };
        const server = fromServer(snap.running);
        if (prev.phase === "running" && prev.timer.id === server.id && descriptionUnsaved.current) {
          return { phase: "running", timer: { ...server, description: prev.timer.description } };
        }
        return { phase: "running", timer: server };
      });
    },
    [clock],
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
    const poll = window.setInterval(onVisible, POLL_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.clearInterval(poll);
    };
  }, [refresh]);

  const runningId = async (): Promise<string | null> => {
    const b = barRef.current;
    if (b.phase !== "running") return null;
    return b.timer.id ?? confirmedStartId.current;
  };

  const reportAndResync = (r: Extract<TimerActionResult<unknown>, { ok: false }>) => {
    notify("error", r.code === "not_found" || r.code === "stopped" ? STOPPED_ELSEWHERE : r.error);
    void refresh();
  };

  const saveDescription = async () => {
    clearTimeout(saveTimer.current);
    if (!descriptionUnsaved.current) return;
    const id = await runningId();
    const b = barRef.current;
    if (!id || b.phase !== "running" || !descriptionUnsaved.current) return;
    descriptionUnsaved.current = false;
    const r = await mutate(() => updateTimerAction(id, { description: b.timer.description }));
    if (!r.ok) reportAndResync(r);
  };

  const start = () => {
    const b = barRef.current;
    if (b.phase !== "idle") return;
    const draft = { description: b.draft.description.trim(), billable: b.draft.billable };
    setBar({ phase: "running", timer: { id: null, ...draft, startedAt: clock.now() + serverMinusClientMs } });
    descriptionUnsaved.current = false;
    confirmedStartId.current = mutate(() => startTimerAction(draft)).then((r) => {
      if (!r.ok) {
        setBar((prev) => (prev.phase === "running" && prev.timer.id === null ? { phase: "idle", draft: { description: prev.timer.description, billable: prev.timer.billable } } : prev));
        notify("error", r.error);
        return null;
      }
      const server = fromServer(r.value.running!);
      setServerMinusClientMs(Date.parse(r.value.serverNow) - clock.now());
      setBar((prev) => {
        if (prev.phase !== "running" || prev.timer.id !== null) return prev;
        const local = prev.timer;
        if (local.description !== server.description) descriptionUnsaved.current = true;
        return { phase: "running", timer: { ...server, description: local.description, billable: local.billable } };
      });
      return server.id;
    });
    void confirmedStartId.current.then((id) => {
      if (id && descriptionUnsaved.current) void saveDescription();
      const b2 = barRef.current;
      if (id && b2.phase === "running" && (b2.timer.id ?? id) === id && b2.timer.billable !== draft.billable) {
        void mutate(() => updateTimerAction(id, { billable: b2.timer.billable })).then((r) => !r.ok && reportAndResync(r));
      }
    });
  };

  const stop = async () => {
    const b = barRef.current;
    if (b.phase !== "running") return;
    clearTimeout(saveTimer.current);
    const pending = descriptionUnsaved.current ? b.timer.description : undefined;
    descriptionUnsaved.current = false;
    setEditingStart(false);
    setBar({ phase: "idle", draft: EMPTY_DRAFT });
    const r = await mutate(async () => {
      const id = b.timer.id ?? (await confirmedStartId.current);
      if (id && pending !== undefined) await updateTimerAction(id, { description: pending });
      return stopTimerAction();
    });
    if (r.ok) {
      notify("info", r.value.discarded ? "Under a second: nothing was saved." : `Saved ${formatDuration(r.value.durationSeconds ?? 0)}.`);
    } else if (r.code === "not_found") {
      notify("error", STOPPED_ELSEWHERE);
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
    const r = await mutate(() => updateTimerAction(b.timer.id!, { billable }));
    if (!r.ok) reportAndResync(r);
  };

  const saveStart = async (startedAt: Date): Promise<string | null> => {
    const id = await runningId();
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
    <section aria-label="Timer" aria-busy={running?.id === null} data-testid="timer-bar" data-state={bar.phase} className="relative">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-2 shadow-xs sm:h-16 sm:flex-nowrap sm:px-3">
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
            if (bar.phase === "idle") start();
            else void saveDescription();
          }}
          className="h-10 min-w-0 flex-1 basis-full rounded-md border border-transparent bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground hover:border-input focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:basis-auto"
        />
        {/* Project and tag pickers (CLK-14) go here. */}
        <div data-slot="timer-pickers" className="hidden sm:block" />
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label="Billable"
          aria-pressed={billable}
          title={billable ? "Billable" : "Non-billable"}
          onClick={() => void toggleBillable()}
          className={cn("text-muted-foreground", billable && "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary")}
        >
          <DollarSign className="size-5" />
        </Button>
        <div className="mx-1 hidden h-8 w-px bg-border sm:block" />
        <div className="relative ml-auto sm:ml-0">
          {running ? (
            <button
              type="button"
              data-testid="timer-elapsed"
              aria-label={`Elapsed ${formatDuration(elapsed)}. Edit start time`}
              aria-expanded={editingStart}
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
          <Button size="lg" onClick={() => void stop()} className="h-10 w-24 bg-destructive text-white uppercase hover:bg-destructive/85">
            Stop
          </Button>
        ) : (
          <Button size="lg" onClick={start} className="h-10 w-24 uppercase">
            Start
          </Button>
        )}
        {/* Timer / manual mode switch (CLK-10) goes here. */}
        <div data-slot="timer-mode" />
      </div>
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
