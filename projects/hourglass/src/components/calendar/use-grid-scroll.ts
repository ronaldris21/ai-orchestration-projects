"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { Spot } from "@/lib/calendar/viewport";

/** The sticky header's height: what it covers of the scrolled grid. */
export const HEADER_PX = 56;

type Options = {
  /** Changes when the grid shows another range, or when the stored zoom has just been read: the open position applies again. */
  openKey: string;
  /** Pixels per minute the zoom step asks for. A day never draws shorter than the grid, whatever it asks. */
  rowScale: number;
  openMinute: number;
  /** The column to bring into view on a narrow screen (today), or -1. */
  focusDay: number;
  days: number;
};

export type Seen = { top: number; bottom: number; width: number };

const headersOf = (el: HTMLElement) => el.querySelectorAll<HTMLElement>('[data-ux="day-header"]');

/** The sideways position that has day column `day` on screen: the current one when it already is. */
function leftShowing(el: HTMLElement, day: number): number {
  const headers = headersOf(el);
  const header = headers[day];
  if (!header) return el.scrollLeft;
  const left = header.offsetLeft - headers[0]!.offsetLeft;
  const room = el.clientWidth - headers[0]!.offsetLeft;
  const seen = left >= el.scrollLeft && left + header.offsetWidth <= el.scrollLeft + room;
  return seen ? el.scrollLeft : left;
}

/**
 * The grid's scrolling: it opens at `openMinute` (and, on a narrow screen, at today), keeps the middle minute in place when
 * the zoom changes, and reports the minutes on screen and a day column's width.
 */
export function useGridScroll({ openKey, rowScale, openMinute, focusDay, days }: Options) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<Seen>({ top: 0, bottom: 1440, width: 160 });
  const [height, setHeight] = useState(0);
  const scale = Math.max(rowScale, (height - HEADER_PX) / 1440);
  const placed = useRef<{ key: string; scale: number; top: number } | null>(null);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    if (placed.current) placed.current.top = el.scrollTop;
    const scaled = placed.current?.scale ?? 1;
    const top = el.scrollTop / scaled;
    const bottom = (el.scrollTop + el.clientHeight - HEADER_PX) / scaled;
    const width = headersOf(el)[0]?.offsetWidth ?? 160;
    setHeight(el.clientHeight);
    setSeen((prev) => (prev.top === top && prev.bottom === bottom && prev.width === width ? prev : { top, bottom, width }));
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const before = placed.current;
    placed.current = { key: openKey, scale, top: before?.top ?? 0 };
    if (before?.key !== openKey) {
      el.scrollTop = openMinute * scale;
      const header = headersOf(el)[focusDay];
      // Today lands in the middle of the days on screen; a wide grid has nothing to scroll sideways.
      el.scrollLeft = header ? header.offsetLeft - header.offsetWidth - (headersOf(el)[0]?.offsetLeft ?? 0) : 0;
    } else if (before.scale !== scale) {
      const half = (el.clientHeight - HEADER_PX) / 2;
      el.scrollTop = ((before.top + half) / before.scale) * scale - half;
    }
    measure();
    // The open position belongs to the range that was opened: the clock and later edits must not move the grid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey, scale, days]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  /** Brings a block's start just under the header, and its day onto a narrow screen. */
  const scrollTo = ({ day, minute }: Spot) => {
    const el = ref.current;
    if (!el) return;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: minute * scale, left: leftShowing(el, day), behavior: smooth ? "smooth" : "auto" });
  };

  return { ref, scale, seen, onScroll: measure, scrollTo };
}
