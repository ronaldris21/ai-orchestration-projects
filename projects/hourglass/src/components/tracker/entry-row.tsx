"use client";

import { memo, useState } from "react";
import { updateEntryRefsAction } from "@/app/(app)/tracker/entry-actions";
import { formatDuration } from "@/lib/time";
import { timeRange } from "./entry-labels";
import { applyPick, type PickChange } from "./picker-options";
import type { ProjectOption, ProjectRef, TagRef } from "./picker-types";
import { ProjectPicker } from "./project-picker";
import { TagPicker } from "./tag-picker";

export type EntryView = {
  id: string;
  description: string;
  billable: boolean;
  startedAt: Date;
  endedAt: Date;
  durationSeconds: number;
  project: ProjectRef | null;
  tags: TagRef[];
};

type Shown = Pick<EntryView, "project" | "tags" | "billable">;

const NETWORK_ERROR = "Couldn't save the change. Check your connection and try again.";

/** What a row shows and saves for its project and tags. A change shows at once and is undone if the server refuses it. */
function useEntryRefs(entry: EntryView) {
  const [seen, setSeen] = useState(entry);
  const [shown, setShown] = useState<Shown>(entry);
  const [error, setError] = useState<string | null>(null);
  if (seen !== entry) {
    setSeen(entry);
    setShown(entry);
  }

  const pick = async (change: PickChange) => {
    const picked = applyPick(shown, change, false);
    if (!picked) return;
    const before = shown;
    setShown(picked.state);
    setError(null);
    let failed: string | null = null;
    try {
      const r = await updateEntryRefsAction(entry.id, picked.patch);
      if (r?.ok) setShown((now) => ({ ...now, billable: r.value.billable }));
      else failed = r?.error ?? NETWORK_ERROR;
    } catch {
      failed = NETWORK_ERROR;
    }
    if (failed) {
      setShown(before);
      setError(failed);
    }
  };

  return { shown, error, pickProject: (project: ProjectOption | null) => void pick({ project }), pickTags: (tags: TagRef[]) => void pick({ tags }) };
}

export const EntryRow = memo(function EntryRow({ entry, timeZone }: { entry: EntryView; timeZone: string }) {
  const range = timeRange(entry.startedAt, entry.endedAt, timeZone);
  const { shown, error, pickProject, pickTags } = useEntryRefs(entry);
  return (
    <li
      data-testid="entry-row"
      className="grid min-h-11 grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-2 text-sm transition-colors duration-(--duration-fast) hover:bg-accent/50 @[560px]:grid-cols-[minmax(0,1fr)_1.5rem_11rem_5.5rem]"
    >
      <div className="col-span-3 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 @[560px]:col-span-1">
        <span data-testid="entry-description" className="min-w-32 flex-1 truncate @[1080px]:min-w-48">{entry.description || <span className="text-muted-foreground">(no description)</span>}</span>
        <div className="flex min-w-0 items-center gap-1">
          <div className="min-w-0 @[900px]:w-60 @[1080px]:w-72">
            <ProjectPicker variant="row" value={shown.project} onChange={pickProject} />
          </div>
          <div className="min-w-0 @[900px]:w-52">
            <TagPicker variant="row" value={shown.tags} onChange={pickTags} />
          </div>
        </div>
      </div>
      <span
        aria-label={shown.billable ? "Billable" : undefined}
        className={shown.billable ? "text-center font-medium text-primary" : "text-center"}
      >
        {shown.billable ? "$" : null}
      </span>
      <span className="whitespace-nowrap text-muted-foreground tabular-nums @[560px]:text-right">
        {range.text}
        {range.extraDays > 0 && <sup className="ml-0.5 text-xs font-medium text-primary">+{range.extraDays}</sup>}
      </span>
      <span data-testid="entry-duration" className="text-right font-semibold tabular-nums">
        {formatDuration(entry.durationSeconds, "full")}
      </span>
      {error && (
        <p role="alert" className="col-span-full text-xs text-destructive">
          {error}
        </p>
      )}
    </li>
  );
});
