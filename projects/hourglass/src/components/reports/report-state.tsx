"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useState } from "react";
import { useSummaryUpdating } from "@/components/reports/summary-updating";
import { serializeSummaryParams, type SummaryParams } from "@/lib/reports/summary-url";
import { serializeWeeklyParams, type WeeklyParams } from "@/lib/reports/weekly-url";

type State<T> = { params: T; go: (next: T) => void };
const StateContext = createContext<State<SummaryParams> | null>(null);

/**
 * The controls' state, one for the whole report: the range and filters above the data and the grouping on it. The served
 * params catch up after a navigation; two quick changes must build on each other, not on the stale page.
 */
export function ReportState({ served, weekly = false, children }: { served: SummaryParams; weekly?: boolean; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { startTransition } = useSummaryUpdating();
  const serialize = (weekly ? serializeWeeklyParams : serializeSummaryParams) as (params: SummaryParams) => string;
  const servedKey = serialize(served);
  const [seenKey, setSeenKey] = useState(servedKey);
  const [params, setParams] = useState(served);
  if (servedKey !== seenKey) {
    setSeenKey(servedKey);
    setParams(served);
  }
  function go(next: SummaryParams) {
    setParams(next);
    startTransition(() => router.replace(`${pathname}?${serialize(next)}`));
  }
  return <StateContext value={{ params, go }}>{children}</StateContext>;
}

export function useReportState(): State<SummaryParams> {
  const state = useContext(StateContext);
  if (!state) throw new Error("useReportState needs a ReportState");
  return state;
}
/** The same state inside a weekly report, which was given weekly params. */
export const useWeeklyState = () => useReportState() as unknown as State<WeeklyParams>;
