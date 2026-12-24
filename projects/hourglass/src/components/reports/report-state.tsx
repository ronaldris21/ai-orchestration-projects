"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useState } from "react";
import { useSummaryUpdating } from "@/components/reports/summary-updating";
import { serializeSummaryParams, type SummaryParams } from "@/lib/reports/summary-url";
import { serializeWeeklyParams, type WeeklyParams } from "@/lib/reports/weekly-url";

type State = { params: SummaryParams; go: (next: SummaryParams) => void };
const ReportStateContext = createContext<State | null>(null);

type Props = { served: SummaryParams; weekly?: boolean; children: React.ReactNode };

/**
 * The controls' state, shared by every control of a report wherever it sits. The served params catch up after a
 * navigation; two quick changes must build on each other, not on the stale page.
 */
export function ReportStateProvider({ served, weekly = false, children }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const { startTransition } = useSummaryUpdating();
  const serialize = (p: SummaryParams) => (weekly ? serializeWeeklyParams(p as WeeklyParams) : serializeSummaryParams(p));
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
  return <ReportStateContext value={{ params, go }}>{children}</ReportStateContext>;
}

export function useReportState<T extends SummaryParams = SummaryParams>(): { params: T; go: (next: T) => void } {
  const value = useContext(ReportStateContext);
  if (!value) throw new Error("useReportState needs a ReportStateProvider");
  return value as unknown as { params: T; go: (next: T) => void };
}
