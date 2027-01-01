"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useTransition, type RefObject } from "react";
import { parsePage } from "@/lib/reports/summary-url";
import type { ArchiveStatus } from "@/server/catalog-common";

export type ListFilters = {
  query: string;
  setQuery: (value: string) => void;
  setStatus: (status: ArchiveStatus) => void;
  clearSearch: () => void;
  /** Sets or removes (null) other URL parameters of the list, keeping the search as typed. */
  setParams: (next: Record<string, string | null>) => void;
  /** Clears the search and removes the named parameters. */
  clearAll: (keys: string[]) => void;
  /** The list searched for `name` alone, every filter as on arrival. */
  show: (name: string) => void;
};

type Change = { status?: ArchiveStatus; q?: string };

/** The URL's parameters with one change made to them, back on page 1. */
function changed(sp: URLSearchParams, { status, q }: Change, params: Record<string, string | null>): URLSearchParams {
  sp.delete("page");
  for (const [key, value] of Object.entries(params)) {
    if (value === null) sp.delete(key);
    else sp.set(key, value);
  }
  if (status === "active") sp.delete("status");
  else if (status !== undefined) sp.set("status", status);
  if (q?.trim()) sp.set("q", q.trim());
  else if (q !== undefined) sp.delete("q");
  return sp;
}

/** Back and Forward change the search under a list that stays mounted: the box follows. */
function useFollowHistory(timer: RefObject<ReturnType<typeof setTimeout> | undefined>, setQuery: (value: string) => void) {
  useEffect(() => {
    function follow() {
      clearTimeout(timer.current);
      setQuery(new URLSearchParams(window.location.search).get("q") ?? "");
    }
    window.addEventListener("popstate", follow);
    return () => window.removeEventListener("popstate", follow);
  }, [timer, setQuery]);
}

/** A search still waiting to be written is dropped by a navigation the list did not ask for, such as a pager link. */
function useDropOnNavigation(address: string, own: RefObject<string | undefined>, timer: RefObject<ReturnType<typeof setTimeout> | undefined>) {
  useEffect(() => {
    if (address !== own.current) clearTimeout(timer.current);
  }, [address, own, timer]);
}

/**
 * A new answer from the server whose page ends before the one the address asks for: the last row of a page left, or
 * the address named a page past the end. Only an answer drawn for the live address counts: right after Back or a link,
 * the rows still on screen belong to the address left behind.
 */
function useClampPage(shown: { page: number } | undefined, address: string, clamp: (page: number) => void) {
  const seen = useRef<object>(undefined);
  useEffect(() => {
    if (!shown || seen.current === shown) return;
    seen.current = shown;
    const live = `${window.location.pathname}?${new URLSearchParams(window.location.search)}`;
    if (address === live) clamp(shown.page);
  });
}

/**
 * The status filter and the debounced search of a catalog list. The URL (`?status=`, `?q=`, `?page=`) is the source of
 * truth, so the server renders the filtered list. Each update changes only the key it names and reads the rest from the
 * URL last asked for while that navigation is on its way, else from the live one: a second change made before the first
 * has landed keeps it, and a debounced search firing after a status change can't put the old status back.
 *
 * Every change starts again at page 1. `shown` is the page the server answered with: a URL that asks past it is rewritten.
 */
export function useListFilters(search: string, shown?: { page: number }): ListFilters {
  const router = useRouter();
  const address = `${usePathname()}?${useSearchParams()}`;
  /** The address this list last wrote, to tell its own navigation from any other. */
  const own = useRef<string>(undefined);
  const [query, setQueryState] = useState(search);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const [pending, startTransition] = useTransition();
  /** The query string last asked for, until the navigation has landed. */
  const asked = useRef<string | null>(null);
  /** A change that left a later page is kept in history, so Back returns to that page. */
  const pushing = useRef(false);
  // In the commit itself: a late effect would also forget a change made between the commit and the effect.
  useLayoutEffect(() => {
    if (pending) return;
    asked.current = null;
    pushing.current = false;
  }, [pending]);

  useFollowHistory(timer, setQueryState);
  useDropOnNavigation(address, own, timer);

  const latest = () => new URLSearchParams(asked.current ?? window.location.search);

  function go(sp: URLSearchParams) {
    const qs = sp.toString();
    asked.current = qs;
    const path = window.location.pathname;
    own.current = `${path}?${qs}`;
    const method = pushing.current ? "push" : "replace";
    startTransition(() => router[method](qs ? `${path}?${qs}` : path, { scroll: false }));
  }

  useClampPage(shown, address, (page) => {
    const sp = latest();
    if (parsePage(sp.get("page") ?? undefined) <= page) return;
    if (page > 1) sp.set("page", String(page));
    else sp.delete("page");
    go(sp);
  });

  function navigate(next: Change, params: Record<string, string | null> = {}) {
    const sp = latest();
    pushing.current ||= sp.has("page");
    go(changed(sp, next, params));
  }

  function clearAll(keys: string[]) {
    clearTimeout(timer.current);
    setQueryState("");
    navigate({ q: "" }, Object.fromEntries(keys.map((key) => [key, null])));
  }

  return {
    query,
    // 250 ms after typing stops.
    setQuery(value) {
      setQueryState(value);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => navigate({ q: value }), 250);
    },
    setStatus(status) {
      clearTimeout(timer.current);
      navigate({ status, q: query });
    },
    clearSearch: () => clearAll([]),
    setParams(next) {
      clearTimeout(timer.current);
      navigate({ q: query }, next);
    },
    clearAll,
    show(name) {
      clearTimeout(timer.current);
      setQueryState(name);
      pushing.current = true;
      go(new URLSearchParams({ q: name }));
    },
  };
}
