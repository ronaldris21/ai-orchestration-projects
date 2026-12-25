/** A timer that has run this long is more likely forgotten than worked. */
export const LONG_TIMER_SECONDS = 10 * 3600;

export const isLongTimer = (elapsedSeconds: number) => elapsedSeconds >= LONG_TIMER_SECONDS;

/** Whole minutes a long timer has run, or null while it is not long: the one value the notice renders from. */
export const longTimerMinutes = (elapsedSeconds: number) => (isLongTimer(elapsedSeconds) ? Math.floor(elapsedSeconds / 60) : null);
