"use client";

// The report's state as its controls see it. The date field, the filters and the grouping selects sit in different
// places on the page and share one copy, so two quick changes build on each other.
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useState } from "react";
import { useSummaryUpdating } from "@/components/reports/summary-updating";
import { serializeSummaryParams, type SummaryParams } from "@/lib/reports/summary-url";
import { serializeWeeklyParams, type WeeklyParams } from "@/lib/reports/weekly-url";

type Nav<T> = { params: T; go: (next: T) => void };

/** The controls' state. The served params catch up after a navigation; two quick changes must build on each other, not on the stale page. */
function useReportNavigation<T extends SummaryParams>(served: T, serialize: (params: T) => string): Nav<T> {
  const router = useRouter();
  const pathname = usePathname();
  const { startTransition } = useSummaryUpdating();
  const servedKey = serialize(served);
  const [seenKey, setSeenKey] = useState(servedKey);
  const [params, setParams] = useState(served);
  if (servedKey !== seenKey) {
    setSeenKey(servedKey);
    setParams(served);
  }
  function go(next: T) {
    setParams(next);
    startTransition(() => router.replace(`${pathname}?${serialize(next)}`));
  }
  return { params, go };
}

const SummaryContext = createContext<Nav<SummaryParams> | null>(null);
const WeeklyContext = createContext<Nav<WeeklyParams> | null>(null);

export function SummaryNav({ served, children }: { served: SummaryParams; children: React.ReactNode }) {
  return <SummaryContext value={useReportNavigation(served, serializeSummaryParams)}>{children}</SummaryContext>;
}

export function WeeklyNav({ served, children }: { served: WeeklyParams; children: React.ReactNode }) {
  return <WeeklyContext value={useReportNavigation(served, serializeWeeklyParams)}>{children}</WeeklyContext>;
}

function required<T>(value: T | null): T {
  if (!value) throw new Error("a report control needs its report's navigation");
  return value;
}

export const useSummaryNav = () => required(useContext(SummaryContext));
export const useWeeklyNav = () => required(useContext(WeeklyContext));
