"use client";

import { createContext, type PropsWithChildren, useContext, useMemo, useState } from "react";

type TimerRunning = { running: boolean; setRunning: (running: boolean) => void };

const Context = createContext<TimerRunning>({ running: false, setRunning: () => {} });

export const useTimerRunning = () => useContext(Context);

/** Whether a timer is running, shared by the timer bar (which owns it) and the entry list below it. `initial` is the server render, so a reload while running starts right. */
export function TimerRunningProvider({ initial, children }: PropsWithChildren<{ initial: boolean }>) {
  const [running, setRunning] = useState(initial);
  const value = useMemo(() => ({ running, setRunning }), [running]);
  return <Context value={value}>{children}</Context>;
}
