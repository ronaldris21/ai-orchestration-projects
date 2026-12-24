"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";

/** A lane narrower than this can't be read, so more lanes than fit become "+N". */
const MIN_LANE_PX = 48;
const HEADER_PX = 64;

type Options = {
  /** Changes when the range on screen does: the grid then scrolls to `openAt` and brings `todayIndex` into view. */
  rangeKey: string;
  openAt: number;
  todayIndex: number;
  pxPerMinute: number;
};

/** The grid's scrolling: where it opens, what stays in place on zoom, what is out of sight, and how many lanes fit a day. */
export function useGridView({ rangeKey, openAt, todayIndex, pxPerMinute }: Options) {
  const scroller = useRef<HTMLDivElement>(null);
  const opened = useRef<string | null>(null);
  const scale = useRef(pxPerMinute);
  const [visible, setVisible] = useState({ from: 0, to: 24 * 60 });
  const [maxLanes, setMaxLanes] = useState(3);

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const from = Math.round(el.scrollTop / scale.current);
    const to = Math.round((el.scrollTop + el.clientHeight - HEADER_PX) / scale.current);
    setVisible((v) => (v.from === from && v.to === to ? v : { from, to }));
    const column = el.querySelector<HTMLElement>('[data-testid="calendar-day-column"]');
    if (column) setMaxLanes(Math.floor(column.clientWidth / MIN_LANE_PX));
  }, []);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // Zooming keeps the time at the top of the grid where it was.
    if (scale.current !== pxPerMinute) el.scrollTop = (el.scrollTop / scale.current) * pxPerMinute;
    scale.current = pxPerMinute;
    if (opened.current !== rangeKey) {
      opened.current = rangeKey;
      el.scrollTop = openAt * pxPerMinute;
      // A narrow grid shows three days: put today in the middle.
      const column = el.querySelector<HTMLElement>('[data-testid="calendar-day-column"]');
      el.scrollLeft = column && todayIndex > 0 ? (todayIndex - 1) * column.offsetWidth : 0;
      // Where it opened (clamped by the scroll range), for whoever waits for a shown and hydrated grid.
      el.dataset.opened = String(Math.round(el.scrollTop));
    }
    measure();
  }, [rangeKey, openAt, todayIndex, pxPerMinute, measure]);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    if (scroller.current) observer.observe(scroller.current);
    return () => observer.disconnect();
  }, [measure]);

  const reveal = useCallback((minute: number) => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.current?.scrollTo({ top: minute * scale.current - 8, behavior: still ? "auto" : "smooth" });
  }, []);

  return { scroller, onScroll: measure, visible, maxLanes, reveal };
}
