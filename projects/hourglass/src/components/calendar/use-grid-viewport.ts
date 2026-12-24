import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { outOfSight, type Span } from "@/lib/calendar/viewport";

type Options = {
  /** Changes when other dates are shown: the grid then opens again. */
  rangeKey: string;
  ppm: number;
  /** The minute to open on. */
  openAt: number;
  /** The column that must be in view on open (today), or -1. */
  focusDay: number;
};

export type DaySpan = Span & { day: number; count: number; minute: number };

const HEADER_PX = 56;
/**
 * The height of the blank row above 00:00 (`h-8` in the grid). Because of it, a scroll of `minute * ppm` puts that minute
 * this far under the header: its hour label shows in full, and a cue fits without covering the block that starts there.
 */
const LEAD_PX = 32;

type Window = { scrollTop: number; height: number; columnWidth: number | null };
const UNMEASURED: Window = { scrollTop: 0, height: 0, columnWidth: null };

const read = (el: HTMLElement): Window => ({
  scrollTop: el.scrollTop,
  height: el.clientHeight - HEADER_PX,
  columnWidth: el.querySelector<HTMLElement>('[data-ux="day-header"]')?.offsetWidth ?? null,
});

const same = (a: Window, b: Window) => (Object.keys(a) as (keyof Window)[]).every((k) => a[k] === b[k]);

/** Puts the grid where it opens, keeps the time at its top while zooming, and tells what is out of sight. */
export function useGridViewport(ref: RefObject<HTMLDivElement | null>, { rangeKey, ppm, openAt, focusDay }: Options) {
  const [window_, setWindow] = useState(UNMEASURED);
  const topMinute = useRef(openAt);
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = read(el);
    setWindow((prev) => (same(prev, next) ? prev : next));
  }, [ref]);

  const open = useEffectEvent(() => {
    const el = ref.current!;
    topMinute.current = openAt;
    el.scrollTop = openAt * ppm;
    el.scrollLeft = Math.max(0, focusDay - 1) * (read(el).columnWidth ?? 0);
    el.dataset.ready = "";
    measure();
  });
  useLayoutEffect(() => open(), [rangeKey]);

  const rescale = useEffectEvent(() => {
    ref.current!.scrollTop = topMinute.current * ppm;
    measure();
  });
  useLayoutEffect(() => rescale(), [ppm]);

  useEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [ref, measure]);

  return {
    columnWidth: window_.columnWidth,
    onScroll: () => {
      topMinute.current = ref.current!.scrollTop / ppm;
      measure();
    },
    /** One column's boxes wholly above and below the window, nearest first. Nothing before the first measure. */
    hidden(spans: readonly DaySpan[]) {
      return outOfSight(window_.columnWidth ? spans : [], window_.scrollTop - LEAD_PX, window_.height);
    },
    reveal(target: DaySpan) {
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      ref.current!.scrollTo({ top: target.top, behavior: smooth ? "smooth" : "auto" });
    },
  };
}
