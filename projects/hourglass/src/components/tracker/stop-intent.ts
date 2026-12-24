// The id of a timer the user told to stop, until the server answers. A cookie, so that the render of a page loaded in
// between knows about it: that render can read the database before the stop commits, or the unload can keep the stop
// from being sent at all.
export const STOP_INTENT_COOKIE = "hourglass-stopping";

/** How long a reload may still send an unanswered stop. It ends the entry when it arrives, so this bounds the extra time. */
const MAX_AGE_SECONDS = 15;

const write = (value: string, maxAge: number) => {
  document.cookie = `${STOP_INTENT_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax`;
};

export const stopIntent = {
  set: (id: string) => write(id, MAX_AGE_SECONDS),
  clear: () => write("", 0),
};
