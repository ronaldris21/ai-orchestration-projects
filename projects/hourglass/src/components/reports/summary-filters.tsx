"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { GROUPS, isCivilDate, serializeSummaryParams, SUB_GROUPS, type Group, type SubGroup, type SummaryParams } from "@/lib/reports/summary-url";
import type { SummaryPreset } from "@/lib/reports/ranges";

const CUSTOM = "custom";
const DIMENSION_LABELS: Record<SubGroup, string> = { project: "Project", client: "Client", user: "User", description: "Description" };

type Props = { params: SummaryParams; presets: SummaryPreset[]; activePreset: string | null };

/** The controls' state. The served params catch up after a navigation; two quick changes (From, then To) must build on
 * each other, not on the stale page. */
function useSummaryNavigation(served: SummaryParams) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const servedKey = serializeSummaryParams(served);
  const [seenKey, setSeenKey] = useState(servedKey);
  const [params, setParams] = useState(served);
  if (servedKey !== seenKey) {
    setSeenKey(servedKey);
    setParams(served);
  }
  function go(next: SummaryParams) {
    setParams(next);
    startTransition(() => router.replace(`${pathname}?${serializeSummaryParams(next)}`));
  }
  return { params, pending, go };
}

/** The report's controls. Each change writes the new state into the URL, and the server renders the report from it. */
export function SummaryFilters({ params: served, presets, activePreset }: Props) {
  const { params, pending, go } = useSummaryNavigation(served);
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

  function changeGroup(group: Group) {
    go({ ...params, group, sub: params.sub === group ? null : params.sub });
  }

  return (
    <form aria-label="Report options" aria-busy={pending || undefined} onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-4">
        <Field label="Date range" htmlFor="range-preset">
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
          <Input id="range-from" type="date" key={served.from} defaultValue={served.from} min="2000-01-01" max="2100-12-31" onChange={(e) => changeDate("from", e.target.value)} className="w-40" />
        </Field>
        <Field label="To" htmlFor="range-to">
          <Input id="range-to" type="date" key={served.to} defaultValue={served.to} min="2000-01-01" max="2100-12-31" onChange={(e) => changeDate("to", e.target.value)} className="w-40" />
        </Field>
        <Field label="Group by" htmlFor="group-by">
          <NativeSelect id="group-by" value={params.group} onChange={(e) => changeGroup(e.target.value as Group)}>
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
      </div>
      {rangeError && (
        <p role="alert" className="text-xs text-destructive">
          {rangeError}
        </p>
      )}
    </form>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}
