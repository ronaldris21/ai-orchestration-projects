"use client";

import { Play } from "lucide-react";
import { memo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import { type Concerns, editEntryDuration, type TimeEdit } from "@/lib/time";
import { MAX_DESCRIPTION_LENGTH } from "@/lib/text";
import { cn } from "@/lib/utils";
import { EntryConfirm } from "./entry-confirm";
import { EntryMenu } from "./entry-menu";
import { EntryTimeEditor } from "./entry-time-editor";
import { InlineEdit } from "./inline-edit";
import { applyPick, type PickChange } from "./picker-options";
import type { ProjectOption, ProjectRef, TagRef } from "./picker-types";
import { ProjectPicker } from "./project-picker";
import { TagPicker } from "./tag-picker";
import type { RowActions, RowChange } from "./use-entry-actions";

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


/** The change that saves a new start and end: the row shows them and the length follows at once. */
function timesChange({ startAt, endAt }: Extract<TimeEdit, { ok: true }>): RowChange {
  return {
    view: { startedAt: startAt, endedAt: endAt, durationSeconds: Math.round((endAt.getTime() - startAt.getTime()) / 1000) },
    server: { startAt: startAt.toISOString(), endAt: endAt.toISOString() },
  };
}

function BillableMark({ billable, onToggle }: { billable: boolean; onToggle: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label="Billable"
      aria-pressed={billable}
      title={billable ? "Billable" : "Non-billable"}
      onClick={onToggle}
      className={cn("font-medium", billable ? "bg-accent text-primary" : "text-muted-foreground")}
    >
      $
    </Button>
  );
}

/** The question a row asks when the server wants a yes before saving an overlap: what the yes button says, and how to resend the write with the yes. */
type Ask = { concerns: Concerns; label: string; retry: () => Promise<void> };

/** The row's question state: `askAbout(label, run)(false)` runs a write; when the server asks, the question shows until it is answered or dropped. */
function useAsk() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [asking, setAsking] = useState(false);
  const askAbout = (label: string, run: (confirmed: boolean) => Promise<Concerns | null>) => {
    const attempt = async (confirmed: boolean) => {
      setAsking(true);
      const concerns = await run(confirmed);
      setAsking(false);
      setAsk(concerns && { concerns, label, retry: () => attempt(true) });
    };
    return attempt;
  };
  return { ask, setAsk, asking, askAbout };
}

/** Continue and the ⋮ menu (Duplicate, Delete). */
function RowButtons({ onContinue, onDuplicate, onDelete }: { onContinue: () => void; onDuplicate: () => void; onDelete: () => void }) {
  return (
    <div className="col-start-3 row-start-1 flex justify-end @[560px]:col-start-auto @[560px]:row-start-auto">
      <Button type="button" variant="ghost" size="icon" aria-label="Continue" title="Continue this entry" onClick={onContinue} className="text-muted-foreground">
        <Play />
      </Button>
      <EntryMenu onDuplicate={onDuplicate} onDelete={onDelete} />
    </div>
  );
}

function RangeText({ startedAt, endedAt }: Pick<EntryView, "startedAt" | "endedAt">) {
  const range = useFormat().timeRange(startedAt, endedAt);
  return (
    <span className="text-muted-foreground tabular-nums @[560px]:text-right">
      {range.text}
      {range.extraDays > 0 && <sup className="ml-0.5 text-xs font-medium text-primary">+{range.extraDays}</sup>}
    </span>
  );
}

type Props = {
  entry: EntryView;
  timeZone: string;
  actions: RowActions;
  /** Continue and the ⋮ menu. A surface that has its own Delete (the calendar dialog) turns them off. */
  showActions?: boolean;
};

export const EntryRow = memo(function EntryRow({ entry, timeZone, actions, showActions = true }: Props) {
  const [error, setError] = useState<string | null>(null);
  const { ask, setAsk, asking, askAbout } = useAsk();
  const fmt = useFormat();
  const change = (c: RowChange) => void actions.change(entry, c);
  const pick = (c: PickChange) => {
    const picked = applyPick(entry, c, false);
    if (picked) change({ view: picked.state, server: picked.patch });
  };
  const saveDuration = (text: string): string | null => {
    const edit = editEntryDuration(entry, text);
    if (!edit.ok) return edit.error;
    void askAbout("Save anyway", (confirmed) => actions.change(entry, timesChange(edit), confirmed))(false);
    return null;
  };

  return (
    <li
      data-testid="entry-row"
      className={cn(
        "grid min-h-11 grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-4 py-2 text-sm transition-colors duration-(--duration-fast) hover:bg-accent/50 @[560px]:gap-x-3",
        showActions ? "@[560px]:grid-cols-[minmax(0,1fr)_2rem_11rem_5.5rem_4rem]" : "@[560px]:grid-cols-[minmax(0,1fr)_2rem_11rem_5.5rem]",
      )}
    >
      <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 @[560px]:col-span-1">
        <InlineEdit
          label="Edit description"
          value={entry.description}
          maxLength={MAX_DESCRIPTION_LENGTH}
          onError={setError}
          commit={(text) => {
            change({ view: { description: text.trim() }, server: { description: text } });
            return null;
          }}
          className="min-w-32 flex-1 truncate text-left @[1080px]:min-w-48"
          inputClassName="min-w-32 flex-1"
        >
          {entry.description || <span className="text-muted-foreground">(no description)</span>}
        </InlineEdit>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-1 @[900px]:w-auto @[900px]:flex-nowrap">
          <div className="max-w-full min-w-0 @[900px]:w-60 @[1080px]:w-66">
            <ProjectPicker variant="row" value={entry.project} onChange={(project: ProjectOption | null) => pick({ project })} />
          </div>
          <div className="max-w-full min-w-0 @[900px]:w-40">
            <TagPicker variant="row" value={entry.tags} onChange={(tags) => pick({ tags })} />
          </div>
        </div>
      </div>
      <BillableMark billable={entry.billable} onToggle={() => change({ view: { billable: !entry.billable }, server: { billable: !entry.billable } })} />
      <EntryTimeEditor entry={entry} timeZone={timeZone} onSave={(edit, confirmed) => actions.change(entry, timesChange(edit), confirmed)}>
        <RangeText startedAt={entry.startedAt} endedAt={entry.endedAt} />
      </EntryTimeEditor>
      <InlineEdit
        label="Edit duration"
        value={fmt.durationExact(entry.durationSeconds)}
        commit={saveDuration}
        onError={setError}
        className="justify-self-end text-right font-semibold tabular-nums"
        inputClassName="w-24 text-right tabular-nums"
      >
        <span data-testid="entry-duration">{fmt.duration(entry.durationSeconds)}</span>
      </InlineEdit>
      {showActions && (
        <RowButtons onContinue={() => actions.resume(entry)} onDuplicate={() => void askAbout("Duplicate anyway", (confirmed) => actions.duplicate(entry, confirmed))(false)} onDelete={() => actions.remove(entry)} />
      )}
      {ask && (
        <div className="col-span-full">
          <EntryConfirm concerns={ask.concerns} disabled={asking} confirmLabel={ask.label} backLabel="Cancel" onFix={() => setAsk(null)} onConfirm={() => void ask.retry()} />
        </div>
      )}
      {error && (
        <p role="alert" className="col-span-full text-xs text-destructive">
          {error}
        </p>
      )}
    </li>
  );
});
