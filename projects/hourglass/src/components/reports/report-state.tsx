"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useState } from "react";
import { useSummaryUpdating } from "@/components/reports/summary-updating";
import { serializeSummaryParams, type SummaryParams } from "@/lib/reports/summary-url";
import { serializeWeeklyParams, type WeeklyParams } from "@/lib/reports/weekly-url";

type State<T> = { params: T; go: (next: T) => void };

/**
 * The controls' state. The served params catch up after a navigation; two quick changes must build on each other, not
 * on the stale page. The toolbar and the table's own grouping controls share one of these, so neither undoes the other.
 */
function useReportNavigation<T extends SummaryParams>(served: T, serialize: (params: T) => string): State<T> {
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
    startTransition(() => router.replace(`${pathname}?${serialize(next)}`, { scroll: false }));
  }
  return { params, go };
}

const SummaryContext = createContext<State<SummaryParams> | null>(null);
const WeeklyContext = createContext<State<WeeklyParams> | null>(null);

export function SummaryState({ served, children }: { served: SummaryParams; children: React.ReactNode }) {
  return <SummaryContext value={useReportNavigation(served, serializeSummaryParams)}>{children}</SummaryContext>;
}

export function WeeklyState({ served, children }: { served: WeeklyParams; children: React.ReactNode }) {
  return <WeeklyContext value={useReportNavigation(served, serializeWeeklyParams)}>{children}</WeeklyContext>;
}

export function useSummaryState(): State<SummaryParams> {
  const state = useContext(SummaryContext);
  if (!state) throw new Error("useSummaryState needs a SummaryState");
  return state;
}

export function useWeeklyState(): State<WeeklyParams> {
  const state = useContext(WeeklyContext);
  if (!state) throw new Error("useWeeklyState needs a WeeklyState");
  return state;
}
