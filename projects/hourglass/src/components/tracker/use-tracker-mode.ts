import { useCallback, useSyncExternalStore } from "react";

export type TrackerMode = "timer" | "manual";

const listeners = new Set<() => void>();
const storageKey = (userId: string) => `hourglass:tracker-mode:${userId}`;

function read(userId: string): TrackerMode {
  try {
    return localStorage.getItem(storageKey(userId)) === "manual" ? "manual" : "timer";
  } catch {
    return "timer";
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** The timer bar's mode, remembered per user in localStorage. The server render is always "timer"; the stored choice applies right after hydration. */
export function useTrackerMode(userId: string): [TrackerMode, (mode: TrackerMode) => void] {
  const mode = useSyncExternalStore(
    subscribe,
    () => read(userId),
    (): TrackerMode => "timer",
  );
  const setMode = useCallback(
    (next: TrackerMode) => {
      try {
        localStorage.setItem(storageKey(userId), next);
      } catch {}
      listeners.forEach((l) => l());
    },
    [userId],
  );
  return [mode, setMode];
}
