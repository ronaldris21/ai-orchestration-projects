"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Props = {
  page: number;
  pageCount: number;
  pageSize: number;
  /** Rows over all the pages. */
  count: number;
  path: string;
  /** The list's state in the URL (search, filters, sort), without the page. */
  query: string;
  /** Takes over a plain click, for a caller that navigates inside its own transition. */
  onNavigate?: (href: string) => void;
  rangeTestId?: string;
};

const number = (n: number) => n.toLocaleString("en-US");

type EndProps = { label: "Previous" | "Next"; href: string; off: boolean; onNavigate?: (href: string) => void };

/**
 * One way out of this page. At the first or last page it stays a link, marked disabled: swapping it for a disabled
 * button would drop the keyboard focus of whoever just reached the end.
 */
function PageEnd({ label, href, off, onNavigate }: EndProps) {
  const Arrow = label === "Previous" ? ChevronLeft : ChevronRight;
  return (
    <Link
      href={href}
      aria-disabled={off || undefined}
      className={cn(buttonVariants({ variant: "outline" }), "max-md:size-11 max-md:px-0 aria-disabled:pointer-events-none aria-disabled:opacity-50")}
      onClick={off ? (event) => event.preventDefault() : undefined}
      onNavigate={
        onNavigate &&
        ((event) => {
          event.preventDefault();
          onNavigate(href);
        })
      }
    >
      {label === "Previous" && <Arrow aria-hidden />}
      <span className="max-md:sr-only">{label}</span>
      {label === "Next" && <Arrow aria-hidden />}
    </Link>
  );
}

/** "Showing 51–100 of 1,240" and the way to the pages around this one. Nothing when everything fits on one page. */
export function Pager({ page, pageCount, pageSize, count, path, query, onNavigate, rangeTestId }: Props) {
  if (pageCount <= 1) return null;
  const hrefOf = (to: number) => {
    const search = [query, to > 1 ? `page=${to}` : ""].filter(Boolean).join("&");
    return search ? `${path}?${search}` : path;
  };
  const end = (label: EndProps["label"], to: number) => {
    const off = to < 1 || to > pageCount;
    return <PageEnd label={label} href={hrefOf(off ? page : to)} off={off} onNavigate={off ? undefined : onNavigate} />;
  };
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3">
      <p data-testid={rangeTestId} aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
        Showing {number((page - 1) * pageSize + 1)}–{number(Math.min(page * pageSize, count))} of {number(count)}
      </p>
      <div className="flex items-center gap-3 max-md:w-full max-md:justify-between">
        {end("Previous", page - 1)}
        <span className="text-sm tabular-nums">
          Page {number(page)} of {number(pageCount)}
        </span>
        {end("Next", page + 1)}
      </div>
    </nav>
  );
}
