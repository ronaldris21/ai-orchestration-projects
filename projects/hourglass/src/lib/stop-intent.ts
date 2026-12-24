// A timer the user told to stop, until the server answers. It is kept in a cookie, so that the render of a page loaded
// in between knows about it: that render can read the database before the stop commits, or the unload can keep the stop
// from being sent at all.

/** `clickedAt` is the browser's clock when Stop was pressed. Only the time since then goes to the server, so its skew cancels out. */
export type StopIntent = { id: string; clickedAt: number };

export const STOP_INTENT_COOKIE = "hourglass-stopping";

/** How long after the press a stop may still be sent and honoured. Later than this, the timer is left running. */
export const STOP_MAX_AGE_MS = 5 * 60_000;

export function readStopIntent(cookie: string | undefined): StopIntent | undefined {
  const [id, at] = (cookie ?? "").split(".");
  const clickedAt = Number(at);
  return id && clickedAt > 0 ? { id, clickedAt } : undefined;
}

const write = (value: string, maxAgeSeconds: number) => {
  document.cookie = `${STOP_INTENT_COOKIE}=${value}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax`;
};

export const stopIntent = {
  set: ({ id, clickedAt }: StopIntent) => write(`${id}.${clickedAt}`, STOP_MAX_AGE_MS / 1000),
  clear: () => write("", 0),
};
