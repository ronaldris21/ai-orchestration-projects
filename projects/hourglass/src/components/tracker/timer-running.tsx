"use client";

import { createContext, type PropsWithChildren, useCallback, useContext, useMemo, useState } from "react";

type TimerRunning = {
  /** True while a timer runs, and after it stops until the list shows the new entry (or `release` says there is none). */
  showRunning: boolean;
  running: boolean;
  setRunning: (running: boolean) => void;
  release: () => void;
};

const Context = createContext<TimerRunning>({ showRunning: false, running: false, setRunning: () => {}, release: () => {} });

export const useTimerRunning = () => useContext(Context);

type State = { running: boolean; held: boolean };

/**
 * Whether a timer is running, shared by the timer bar (which owns it) and the entry list below it. `initial` is the server
 * render, so a reload while running starts right. Stopping keeps `showRunning` on until the list releases it, so the card
 * never shows "No time tracked yet" between the stop and the refreshed list.
 */
export function TimerRunningProvider({ initial, children }: PropsWithChildren<{ initial: boolean }>) {
  const [state, setState] = useState<State>({ running: initial, held: initial });
  const setRunning = useCallback((running: boolean) => setState((s) => (s.running === running ? s : { running, held: running || s.held })), []);
  const release = useCallback(() => setState((s) => (s.held ? { ...s, held: false } : s)), []);
  const value = useMemo(() => ({ showRunning: state.running || state.held, running: state.running, setRunning, release }), [state, setRunning, release]);
  return <Context value={value}>{children}</Context>;
}
