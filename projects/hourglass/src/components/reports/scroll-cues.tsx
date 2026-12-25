"use client";

import { useEffect, useRef } from "react";

/**
 * Marks its box while the table inside can scroll further: `data-more-start` and `data-more-end`, which the table's
 * sticky columns style as an edge shade and an arrow. The server draws the table; this only watches it.
 */
export function ScrollCues({ children, ...props }: React.ComponentProps<"div">) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = box.current;
    const scroller = node?.querySelector('[data-slot="table-container"]');
    if (!node || !scroller?.firstElementChild) return;
    const mark = () => {
      node.toggleAttribute("data-more-start", scroller.scrollLeft > 1);
      node.toggleAttribute("data-more-end", scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1);
    };
    const resized = new ResizeObserver(mark);
    resized.observe(scroller);
    resized.observe(scroller.firstElementChild);
    scroller.addEventListener("scroll", mark, { passive: true });
    return () => {
      resized.disconnect();
      scroller.removeEventListener("scroll", mark);
    };
  });
  return (
    <div ref={box} {...props}>
      {children}
    </div>
  );
}
