"use client";

import { useSyncExternalStore } from "react";

const subscribeNever = () => () => {};

/** Says what to do while the page's scripts are not running: CSS shows it after a wait, and the scripts remove it. */
export function LateScriptsNotice(): React.ReactElement | null {
  const ready = useSyncExternalStore(subscribeNever, () => true, () => false);
  if (ready) return null;
  return (
    <p role="alert" data-testid="late-scripts" className="reveal-late mt-3 text-sm">
      This page has not finished loading. If nothing happens when you press Create account, reload the page.
    </p>
  );
}
