"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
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
};

/**
 * The status filter and the debounced search of a catalog list. The URL (`?status=`, `?q=`) is the source of truth,
 * so the server renders the filtered list. Each update changes only the key it names and reads the rest from the URL
 * last asked for while that navigation is on its way, else from the live one: a second change made before the first
 * has landed keeps it, and a debounced search firing after a status change can't put the old status back.
 */
export function useListFilters(search: string): ListFilters {
  const router = useRouter();
  const pathname = usePathname();
  const [query, setQueryState] = useState(search);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const [pending, startTransition] = useTransition();
  /** The query string last asked for, until the navigation has landed. */
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (!pending) asked.current = null;
  }, [pending]);

  function navigate(next: { status?: ArchiveStatus; q?: string }, params: Record<string, string | null> = {}) {
    const sp = new URLSearchParams(asked.current ?? window.location.search);
    for (const [key, value] of Object.entries(params)) {
      if (value === null) sp.delete(key);
      else sp.set(key, value);
    }
    if (next.status !== undefined) {
      if (next.status === "active") sp.delete("status");
      else sp.set("status", next.status);
    }
    if (next.q !== undefined) {
      if (next.q.trim()) sp.set("q", next.q.trim());
      else sp.delete("q");
    }
    const qs = sp.toString();
    asked.current = qs;
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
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
    clearSearch() {
      clearTimeout(timer.current);
      setQueryState("");
      navigate({ q: "" });
    },
    setParams(next) {
      clearTimeout(timer.current);
      navigate({ q: query }, next);
    },
    clearAll(keys) {
      clearTimeout(timer.current);
      setQueryState("");
      navigate({ q: "" }, Object.fromEntries(keys.map((key) => [key, null])));
    },
  };
}
