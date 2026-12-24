"use client";

import { useEffect, useRef } from "react";

/**
 * For a bar stuck to the top of a scrolling list: sets `--sticky-bar` on its parent to the bar's height, however it
 * wraps, so what follows can keep that much scroll margin and the keyboard never focuses something behind the bar.
 */
export function useStickyBar() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = ref.current;
    const parent = bar?.parentElement;
    if (!bar || !parent) return;
    const observer = new ResizeObserver(() => parent.style.setProperty("--sticky-bar", `${bar.offsetHeight}px`));
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  return ref;
}
