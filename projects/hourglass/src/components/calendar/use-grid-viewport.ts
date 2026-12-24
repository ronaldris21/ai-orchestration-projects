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

export type DaySpan = Span & { day: number; count: number };

const GUTTER_PX = 64;
const HEADER_PX = 56;

type Window = { scrollTop: number; scrollLeft: number; height: number; width: number; columnWidth: number | null };
const UNMEASURED: Window = { scrollTop: 0, scrollLeft: 0, height: 0, width: 0, columnWidth: null };

const read = (el: HTMLElement): Window => ({
  scrollTop: el.scrollTop,
  scrollLeft: el.scrollLeft,
  height: el.clientHeight - HEADER_PX,
  width: el.clientWidth - GUTTER_PX,
  columnWidth: el.querySelector<HTMLElement>('[data-ux="day-header"]')?.offsetWidth ?? null,
});

const same = (a: Window, b: Window) => (Object.keys(a) as (keyof Window)[]).every((k) => a[k] === b[k]);

/** The boxes in the columns that are on screen sideways (all of them, unless a phone shows three days of a week). */
function inView(spans: readonly DaySpan[], { scrollLeft, width, columnWidth }: Window): DaySpan[] {
  if (!columnWidth) return [];
  return spans.filter((s) => {
    const middle = (s.day + 0.5) * columnWidth - scrollLeft;
    return middle > 0 && middle < width;
  });
}

const total = (spans: readonly DaySpan[]) => spans.reduce((n, s) => n + s.count, 0);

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
    hidden(spans: readonly DaySpan[]) {
      const { above, below } = outOfSight(inView(spans, window_), window_.scrollTop, window_.height);
      return { above: total(above), below: total(below) };
    },
    /** Scrolls to the nearest box out of sight in that direction. */
    reveal(spans: readonly DaySpan[], direction: -1 | 1) {
      const { above, below } = outOfSight(inView(spans, window_), window_.scrollTop, window_.height);
      const target = direction < 0 ? above[0] : below[0];
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (target) ref.current!.scrollTo({ top: target.top - 8, behavior: smooth ? "smooth" : "auto" });
    },
  };
}
