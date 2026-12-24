"use client";

import { useEffect } from "react";

/** What starts a title this hook wrote, and no page's own title. */
const MARK = "▶ ";
let pageTitle = "";

export const timerTitle = (elapsed: string, description: string) => `${MARK}${elapsed} · ${description || "(no description)"}`;

/**
 * Shows `title` (a `timerTitle`) in the tab while it is not null. The page's own title, also one a navigation sets
 * meanwhile, is kept and put back afterwards. A title that starts with the mark is never taken for a page's, so two
 * users of the hook can't answer each other's writes forever.
 */
export function useTabTitle(title: string | null) {
  useEffect(() => {
    if (title === null) return;
    const show = () => {
      if (document.title.startsWith(MARK)) return;
      pageTitle = document.title;
      document.title = title;
    };
    if (document.title.startsWith(MARK)) document.title = title;
    else show();
    const observer = new MutationObserver(show);
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      if (document.title.startsWith(MARK)) document.title = pageTitle;
    };
  }, [title]);
}
