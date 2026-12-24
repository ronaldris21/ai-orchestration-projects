"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { ReportFilters } from "@/components/reports/report-filters";
import { UpdatingIndicator, useSummaryUpdating } from "@/components/reports/summary-updating";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { NO_FILTERS, type ReportFilterOptions } from "@/lib/reports/filters";
import { GROUPS, isCivilDate, serializeSummaryParams, SUB_GROUPS, type Group, type SubGroup, type SummaryParams } from "@/lib/reports/summary-url";
import type { SummaryPreset } from "@/lib/reports/ranges";
import { cn } from "@/lib/utils";

const CUSTOM = "custom";
const DIMENSION_LABELS: Record<SubGroup, string> = { project: "Project", client: "Client", user: "User", tag: "Tag", description: "Description" };

type Props = {
  params: SummaryParams;
  options: ReportFilterOptions;
  presets: SummaryPreset[];
  activePreset: string | null;
  /** The "Group by" selects. A report that doesn't group turns them off and keeps the choice in its URL. */
  grouping?: boolean;
};

/** The controls' state. The served params catch up after a navigation; two quick changes (From, then To) must build on
 * each other, not on the stale page. */
export function useSummaryNavigation<T extends SummaryParams>(served: T, serialize: (params: T) => string = serializeSummaryParams) {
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

/** The report's controls. Each change writes the new state into the URL, and the server renders the report from it. */
export function SummaryFilters({ params: served, options, presets, activePreset, grouping = true }: Props) {
  const { params, go } = useSummaryNavigation(served);
  const [rangeError, setRangeError] = useState<string | null>(null);

  function changeDate(field: "from" | "to", value: string) {
    const next = { ...params, [field]: value };
    if (!isCivilDate(next.from) || !isCivilDate(next.to)) return;
    if (next.from > next.to) {
      setRangeError("The start date must not be after the end date.");
      return;
    }
    setRangeError(null);
    go(next);
  }

  return (
    <form aria-label="Report options" data-testid="summary-filters" onSubmit={(e) => e.preventDefault()} className="relative flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-4 lg:flex lg:flex-wrap lg:items-end">
        <Field label="Date range" className="col-span-2 lg:col-auto" htmlFor="range-preset">
          <NativeSelect
            id="range-preset"
            value={activePreset ?? CUSTOM}
            onChange={(e) => {
              const preset = presets.find((p) => p.name === e.target.value);
              if (!preset) return;
              setRangeError(null);
              go({ ...params, from: preset.from, to: preset.to });
            }}
          >
            {presets.map((p) => (
              <option key={p.name} value={p.name}>
                {p.label}
              </option>
            ))}
            <option value={CUSTOM}>Custom range</option>
          </NativeSelect>
        </Field>
        <Field label="From" htmlFor="range-from">
          <Input id="range-from" type="date" key={served.from} defaultValue={served.from} min="2000-01-01" max="2100-12-31" onChange={(e) => changeDate("from", e.target.value)} className="lg:w-40" />
        </Field>
        <Field label="To" htmlFor="range-to">
          <Input id="range-to" type="date" key={served.to} defaultValue={served.to} min="2000-01-01" max="2100-12-31" onChange={(e) => changeDate("to", e.target.value)} className="lg:w-40" />
        </Field>
        {grouping && <Grouping params={params} go={go} />}
      </div>
      <ReportFilters filters={params.filters ?? NO_FILTERS} options={options} onChange={(filters) => go({ ...params, filters })} />
      <UpdatingIndicator />
      {rangeError && (
        <p role="alert" className="text-xs text-destructive">
          {rangeError}
        </p>
      )}
    </form>
  );
}

function Grouping({ params, go }: { params: SummaryParams; go: (next: SummaryParams) => void }) {
  return (
    <>
      <Field label="Group by" htmlFor="group-by">
        <NativeSelect
          id="group-by"
          value={params.group}
          onChange={(e) => {
            const group = e.target.value as Group;
            go({ ...params, group, sub: params.sub === group ? null : params.sub });
          }}
        >
          {GROUPS.map((g) => (
            <option key={g} value={g}>
              {DIMENSION_LABELS[g]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Then by" htmlFor="sub-group">
        <NativeSelect id="sub-group" value={params.sub ?? ""} onChange={(e) => go({ ...params, sub: (e.target.value || null) as SubGroup | null })}>
          <option value="">None</option>
          {SUB_GROUPS.filter((g) => g !== params.group).map((g) => (
            <option key={g} value={g}>
              {DIMENSION_LABELS[g]}
            </option>
          ))}
        </NativeSelect>
      </Field>
    </>
  );
}

function Field({ label, htmlFor, className, children }: { label: string; htmlFor: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}
