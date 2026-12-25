"use client";

import { useCallback, useEffect, useState } from "react";
import { whereItRuns } from "./stop-and-check";

/**
 * What a Stop said of a timer that runs on in another workspace. It stays until the person closes it. When the timer on
 * the page changes, or the server draws the page again (`drawn` is what it drew), the server is asked once more: the
 * message goes if the timer has ended, or if the page now shows the workspace it runs in.
 */
export function useStillRuns(shownId: string | null, drawn: unknown) {
  const [said, setSaid] = useState<{ id: string; text: string; drawn: unknown } | null>(null);

  useEffect(() => {
    const redrawn = said?.drawn !== drawn;
    if (!said || (said.id === shownId && !redrawn)) return;
    let latest = true;
    whereItRuns(said.id).then(
      (place) => latest && (!place || (redrawn && place.here)) && setSaid(null),
      () => {}, // not known: what was said stays
    );
    return () => {
      latest = false;
    };
  }, [said, shownId, drawn]);

  const say = useCallback((id: string, text: string) => setSaid({ id, text, drawn }), [drawn]);
  const close = useCallback(() => setSaid(null), []);
  /** A read found that timer in the workspace the page shows, so where to look for it is no longer the question. */
  const found = useCallback((timer: { id: string } | null) => setSaid((now) => (now && now.id === timer?.id ? null : now)), []);
  return { text: said?.text ?? null, say, close, found };
}
