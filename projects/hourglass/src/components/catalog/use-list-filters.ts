"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ArchiveStatus } from "@/server/catalog-common";

export type ListFilters = {
  query: string;
  setQuery: (value: string) => void;
  setStatus: (status: ArchiveStatus) => void;
  clearSearch: () => void;
};

/**
 * The status filter and the debounced search of a catalog list. The URL (`?status=`, `?q=`) is the source of truth,
 * so the server renders the filtered list. Each update changes only the key it names and reads the rest from the live
 * URL, so a debounced search firing after a status change can't put the old status back.
 */
export function useListFilters(search: string): ListFilters {
  const router = useRouter();
  const pathname = usePathname();
  const [query, setQueryState] = useState(search);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function navigate(next: { status?: ArchiveStatus; q?: string }) {
    const sp = new URLSearchParams(window.location.search);
    if (next.status !== undefined) {
      if (next.status === "active") sp.delete("status");
      else sp.set("status", next.status);
    }
    if (next.q !== undefined) {
      if (next.q.trim()) sp.set("q", next.q.trim());
      else sp.delete("q");
    }
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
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
  };
}
