"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ArchiveStatus } from "@/server/catalog-common";

export type ListFilters = {
  query: string;
  setQuery: (value: string) => void;
  setStatus: (status: ArchiveStatus) => void;
  clearSearch: () => void;
  /** Sets other list parameters in the URL; an empty value removes its key. */
  setParams: (params: Record<string, string>) => void;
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

  function navigate(next: Record<string, string>) {
    const sp = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(next)) {
      if (value.trim()) sp.set(key, value.trim());
      else sp.delete(key);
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
      navigate({ status: status === "active" ? "" : status, q: query });
    },
    clearSearch() {
      clearTimeout(timer.current);
      setQueryState("");
      navigate({ q: "" });
    },
    setParams(params) {
      clearTimeout(timer.current);
      navigate({ ...params, q: query });
    },
  };
}
