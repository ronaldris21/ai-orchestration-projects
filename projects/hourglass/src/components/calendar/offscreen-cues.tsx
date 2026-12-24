"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { offscreen, type DayItem } from "@/lib/calendar/layout";
import { MIN_BLOCK_PX } from "./entry-block";
import { HEADER_PX } from "./time-grid";
import type { CalendarEntry } from "./types";

type Props = { scroller: React.RefObject<HTMLDivElement | null>; items: DayItem<CalendarEntry>[]; pxPerMinute: number };

/** The minutes on screen, as the grid scrolls, zooms or resizes. */
function useVisibleMinutes(scroller: Props["scroller"], pxPerMinute: number) {
  const [view, setView] = useState<{ from: number; to: number } | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = () => {
      const from = Math.round(el.scrollTop / pxPerMinute);
      const to = Math.round((el.scrollTop + el.clientHeight - HEADER_PX) / pxPerMinute);
      setView((prev) => (prev?.from === from && prev.to === to ? prev : { from, to }));
    };
    read();
    el.addEventListener("scroll", read, { passive: true });
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", read);
      observer.disconnect();
    };
  }, [scroller, pxPerMinute]);
  return view;
}

/** "2 earlier" and "1 later" at the grid's edges when entries are out of view; pressing one scrolls to the nearest. */
export function OffscreenCues({ scroller, items, pxPerMinute }: Props) {
  const view = useVisibleMinutes(scroller, pxPerMinute);
  if (!view) return null;
  const { above, aboveStart, below, belowStart } = offscreen(items, { ...view, minMinutes: MIN_BLOCK_PX / pxPerMinute });
  const go = (minute: number) => {
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.current?.scrollTo({ top: minute * pxPerMinute - 8, behavior: smooth ? "smooth" : "auto" });
  };
  const cue = "absolute left-1/2 z-30 -translate-x-1/2 rounded-full shadow-md";
  return (
    <>
      {aboveStart !== null && (
        <Button variant="outline" size="xs" className={cue} style={{ top: HEADER_PX + 8 }} onClick={() => go(aboveStart)}>
          <ArrowUp aria-hidden data-icon="inline-start" />
          {above} earlier
        </Button>
      )}
      {belowStart !== null && (
        <Button variant="outline" size="xs" className={`${cue} bottom-2`} onClick={() => go(belowStart)}>
          <ArrowDown aria-hidden data-icon="inline-start" />
          {below} later
        </Button>
      )}
    </>
  );
}
