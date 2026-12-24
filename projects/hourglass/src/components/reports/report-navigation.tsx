"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useState } from "react";
import { useSummaryUpdating } from "@/components/reports/summary-updating";
import { serializeSummaryParams, type SummaryParams } from "@/lib/reports/summary-url";
import { serializeWeeklyParams, type WeeklyParams } from "@/lib/reports/weekly-url";

type Navigation<T> = { params: T; go: (next: T) => void };

/** The controls' state. The served params catch up after a navigation; two quick changes (a filter, then a group) must
 * build on each other, not on the stale page. */
function useReportState<T>(served: T, serialize: (params: T) => string): Navigation<T> {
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

const SummaryContext = createContext<Navigation<SummaryParams> | null>(null);
const WeeklyContext = createContext<Navigation<WeeklyParams> | null>(null);

/** Holds a report's URL state for every control on the page: the toolbar above the data and the ones beside it. */
export function SummaryParamsProvider({ served, children }: { served: SummaryParams; children: React.ReactNode }) {
  return <SummaryContext value={useReportState(served, serializeSummaryParams)}>{children}</SummaryContext>;
}

export function WeeklyParamsProvider({ served, children }: { served: WeeklyParams; children: React.ReactNode }) {
  return <WeeklyContext value={useReportState(served, serializeWeeklyParams)}>{children}</WeeklyContext>;
}

export function useSummaryParams(): Navigation<SummaryParams> {
  const value = useContext(SummaryContext);
  if (!value) throw new Error("useSummaryParams needs a SummaryParamsProvider");
  return value;
}

export function useWeeklyParams(): Navigation<WeeklyParams> {
  const value = useContext(WeeklyContext);
  if (!value) throw new Error("useWeeklyParams needs a WeeklyParamsProvider");
  return value;
}
