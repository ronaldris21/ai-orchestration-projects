/**
 * The one entry whose long-timer notice was dismissed, kept in this browser. A user has one running timer, so one key is
 * enough and the next dismissal replaces it: nothing piles up. It holds the entry's random id and nothing else. Where the
 * browser blocks storage, the dismissal lasts until the page is reloaded.
 */
export const DISMISSED_KEY = "hourglass:long-timer-dismissed";

const CHANGED = "hourglass:long-timer-dismissed-here";

let unstored: string | null = null;

function stored(): string | null {
  try {
    return window.localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

export const isDismissed = (entryId: string) => unstored === entryId || stored() === entryId;

export function dismiss(entryId: string) {
  unstored = entryId;
  try {
    window.localStorage.setItem(DISMISSED_KEY, entryId);
  } catch {
    // Blocked or full: `unstored` holds it for this page.
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** Tells `changed` about a dismissal in this tab or in another. */
export function subscribeDismissed(changed: () => void) {
  window.addEventListener(CHANGED, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(CHANGED, changed);
    window.removeEventListener("storage", changed);
  };
}
