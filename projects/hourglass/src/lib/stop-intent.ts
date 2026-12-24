// A timer the user told to stop, while the stop is on its way. It is kept in a cookie, so that the render of a page
// loaded in between knows about it: that render can read the database before the stop commits, or the unload can keep
// the stop from being sent at all. A send that fails, or gets no answer in time, ends the press: nothing sends it later.

/** `clickedAt` is the browser's clock when Stop was pressed. Only the time since then goes to the server, so its skew cancels out. */
export type StopIntent = { id: string; clickedAt: number };

export const STOP_INTENT_COOKIE = "hourglass-stopping";

/** Names a timer whose Stop got no answer in time: the server refuses a send still waiting its turn in the browser. */
export const STOP_GIVEN_UP_COOKIE = "hourglass-stop-given-up";

/** A Stop with no answer for this long has failed. */
export const STOP_ANSWER_LIMIT_MS = 10_000;

/** How long after the press a stop may still be sent and honoured. Later than this, the timer is left running. */
export const STOP_MAX_AGE_MS = 5 * 60_000;

export function readStopIntent(cookie: string | undefined): StopIntent | undefined {
  const [id, at] = (cookie ?? "").split(".");
  const clickedAt = Number(at);
  return id && clickedAt > 0 ? { id, clickedAt } : undefined;
}

const write = (value: string, maxAgeSeconds: number, name = STOP_INTENT_COOKIE) => {
  document.cookie = `${name}=${value}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax`;
};

const forgetGivenUp = () => write("", 0, STOP_GIVEN_UP_COOKIE);

/** A page cut off by its own reload or navigation is gone before this has passed. */
const UNLOAD_GRACE_MS = 1_000;

const key = ({ id, clickedAt }: StopIntent) => `${id}.${clickedAt}`;

/** Presses this page gave up on. A render it kept can still name one, as when the user goes back to the tracker. */
const abandoned = new Set<string>();

export const stopIntent = {
  isAbandoned: (press: StopIntent) => abandoned.has(key(press)),
  set: (press: StopIntent) => {
    forgetGivenUp(); // a new press is wanted again
    write(key(press), STOP_MAX_AGE_MS / 1000);
  },
  clear: () => write("", 0),
  /** For a send with no answer in time: forgets the press and has the server refuse what has not left the browser yet. */
  giveUp: (press: StopIntent) => {
    abandoned.add(key(press));
    write(press.id, STOP_MAX_AGE_MS / 1000, STOP_GIVEN_UP_COOKIE);
    write("", 0);
  },
  /** Once a read sent after giving up has been answered, every send ahead of it has reached the server. */
  forgetGivenUp,
  /**
   * For a send that got no answer: forgets the press, unless the failure is this page being unloaded. Then this never
   * resolves and the next page still has the cookie. Another press, from another tab, is left alone.
   */
  abandon: (press: StopIntent) =>
    new Promise<void>((done) =>
      setTimeout(() => {
        abandoned.add(key(press));
        if (document.cookie.split("; ").includes(`${STOP_INTENT_COOKIE}=${key(press)}`)) write("", 0);
        done();
      }, UNLOAD_GRACE_MS),
    ),
};

/**
 * `send`'s answer, or a rejection once STOP_ANSWER_LIMIT_MS has passed without one. `limit` is aborted then, which tells
 * `send` to send nothing further.
 */
export async function withinStopLimit<T>(limit: AbortController, send: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      limit.abort();
      reject(new Error("no answer to Stop"));
    }, STOP_ANSWER_LIMIT_MS);
  });
  try {
    return await Promise.race([send(), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Next.js runs a tab's server actions one at a time, so one with no answer holds up every later one, a second press
 * included. A history entry rewritten in place drops the one in front and the rest move on. Nothing is fetched.
 * A navigation away from the page the press was made on has already done that, and what waits now is the new page's.
 */
export function dropUnansweredAction(pressedOn: string) {
  if (window.location.pathname === pressedOn) window.history.replaceState(null, "", window.location.href);
}
