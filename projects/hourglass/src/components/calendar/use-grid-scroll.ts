"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";

export const HEADER_PX = 56;
/** Scroll positions are watched in steps this big, so scrolling doesn't re-render the grid on every frame. */
const STEP_PX = 16;
const LEAD_PX = 8;

export type Viewport = { top: number; height: number; columnWidth: number };

/** What the grid's scroll area shows and how wide a day column is, kept up to date while it scrolls and resizes. */
export function useViewport(scrollerRef: RefObject<HTMLDivElement | null>, ready: boolean, dates: number): [Viewport, () => void] {
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(0);
  const [columnWidth, setColumnWidth] = useState(0);
  const measure = () => {
    if (scrollerRef.current) setTop(Math.round(scrollerRef.current.scrollTop / STEP_PX) * STEP_PX);
  };
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      setHeight(el.clientHeight);
      setColumnWidth(el.querySelector<HTMLElement>('[data-testid="calendar-day-column"]')?.offsetWidth ?? 0);
    });
    observer.observe(el);
    const column = el.querySelector('[data-testid="calendar-day-column"]');
    if (column) observer.observe(column);
    return () => observer.disconnect();
  }, [scrollerRef, ready, dates]);
  return [{ top, height, columnWidth }, measure];
}

type Position = {
  /** Set once the browser has the stored zoom: scrolling before that would be at the wrong scale. */
  ready: boolean;
  /** Which days are shown: a new range is positioned again, an edited entry is not. */
  range: string;
  ppm: number;
  /** The minute to open at; `exact` when nothing asked for it, so no lead is left above. */
  open: { minute: number; exact: boolean };
  today: string;
};

/** Brings today's column into view where the days scroll sideways (narrow screens), with the day before it. */
function showToday(el: HTMLElement, today: string) {
  const column = el.querySelector<HTMLElement>(`[data-testid="calendar-day-column"][data-date="${today}"]`);
  const gutter = el.querySelector<HTMLElement>('[data-testid="calendar-corner"]')?.offsetWidth ?? 0;
  el.scrollLeft = column ? column.offsetLeft - gutter - column.offsetWidth : 0;
}

/** Opens a range where it matters, and keeps the same time at the top through a zoom change. */
export function useGridPosition(scrollerRef: RefObject<HTMLDivElement | null>, { ready, range, ppm, open, today }: Position) {
  const topMinute = useRef(0);
  const placed = useRef<{ range: string; ppm: number } | null>(null);
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el || !ready) return;
    const last = placed.current;
    placed.current = { range, ppm };
    if (last?.range !== range) {
      el.scrollTop = Math.max(0, open.minute * ppm - (open.exact ? 0 : LEAD_PX));
      showToday(el, today);
    } else if (last.ppm !== ppm) el.scrollTop = topMinute.current * ppm;
    else return;
    topMinute.current = el.scrollTop / ppm;
  }, [scrollerRef, ready, range, ppm, open, today]);
  return () => {
    if (scrollerRef.current) topMinute.current = scrollerRef.current.scrollTop / ppm;
  };
}
