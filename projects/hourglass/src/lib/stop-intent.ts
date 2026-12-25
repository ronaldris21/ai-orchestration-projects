// A timer the user told to stop, while the stop is on its way. It is kept in a cookie, so that the render of a page
// loaded in between knows about it: that render can read the database before the stop commits, or the unload can keep
// the stop from being sent at all. A send that fails, or gets no answer in time, ends the press: nothing sends it later.

/** `clickedAt` is the browser's clock when Stop was pressed. Only the time since then goes to the server, so its skew cancels out. */
export type StopIntent = { id: string; clickedAt: number };

export const STOP_INTENT_COOKIE = "hourglass-stopping";

/** How long after the press a stop may still be sent and honoured. Later than this, the timer is left running. */
export const STOP_MAX_AGE_MS = 5 * 60_000;

/**
 * How long Stop waits for its answer, a corrected second send included. A normal one takes well under a second, and a
 * person who sees a spinner for longer than this presses again or leaves.
 */
export const STOP_ANSWER_LIMIT_MS = 10_000;

/**
 * How long a Stop may be on its way before the server refuses it. A browser that gives up can't call back a request that
 * has left, so this must stay under STOP_ANSWER_LIMIT_MS: whatever arrives after the person was told "no answer" is refused.
 */
export const STOP_MAX_TRANSIT_MS = 5_000;

/** How far ahead of the server's clock a send time may be: rounding and small clock steps, not a wrong clock. */
export const STOP_MAX_AHEAD_MS = 1_000;

/** How long Stop waits for this tab's unanswered edits of the timer. Long enough for a slow save, short enough to still feel like Stop. */
export const STOP_EDITS_WAIT_MS = 3_000;

export const msSincePress = ({ clickedAt }: StopIntent, now: number) => Math.max(0, Math.round(now - clickedAt));

export function readStopIntent(cookie: string | undefined): StopIntent | undefined {
  const [id, at] = (cookie ?? "").split(".");
  const clickedAt = Number(at);
  return id && clickedAt > 0 ? { id, clickedAt } : undefined;
}

const write = (value: string, maxAgeSeconds: number) => {
  document.cookie = `${STOP_INTENT_COOKIE}=${value}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax`;
};

/** A page cut off by its own reload or navigation is gone before this has passed. */
const UNLOAD_GRACE_MS = 1_000;

const key = ({ id, clickedAt }: StopIntent) => `${id}.${clickedAt}`;

/** Presses this page gave up on. A render it kept can still name one, as when the user goes back to the tracker. */
const abandoned = new Set<string>();

/** Erases the cookie only while it holds `press`: another one, from another tab, is left alone. */
const clear = (press: StopIntent) => {
  if (document.cookie.split("; ").includes(`${STOP_INTENT_COOKIE}=${key(press)}`)) write("", 0);
};

export const stopIntent = {
  isAbandoned: (press: StopIntent) => abandoned.has(key(press)),
  set: (press: StopIntent) => write(key(press), STOP_MAX_AGE_MS / 1000),
  clear,
  /**
   * For a send that got no answer: forgets the press, unless the failure is this page being unloaded. Then this never
   * resolves and the next page still has the cookie.
   */
  abandon: (press: StopIntent) =>
    new Promise<void>((done) =>
      setTimeout(() => {
        abandoned.add(key(press));
        clear(press);
        done();
      }, UNLOAD_GRACE_MS),
    ),
};
