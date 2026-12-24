"use client";

import { Button } from "@/components/ui/button";
import { MAX_DESCRIPTION_LENGTH } from "@/lib/text";
import { cn } from "@/lib/utils";
import { markBillableToggled, wasBillableToggled } from "./billable-toggled";
import { InlineEdit } from "./inline-edit";
import { applyPick, type PickChange } from "./picker-options";
import type { ProjectOption, ProjectRef, TagRef } from "./picker-types";
import { ProjectPicker } from "./project-picker";
import { TagPicker } from "./tag-picker";
import type { RowChange } from "./use-entry-actions";

type Fields = { id: string; description: string; billable: boolean; project: ProjectRef | null; tags: TagRef[] };

/** The edits of the fields a finished and a running entry share, each as one row change. */
export function fieldEdits(entry: Fields, change: (change: RowChange) => void) {
  return {
    change,
    pick: (c: PickChange) => {
      const picked = applyPick(entry, c, wasBillableToggled(entry.id));
      if (picked) change({ view: picked.state, server: picked.patch });
    },
    toggleBillable: () => {
      markBillableToggled(entry.id);
      change({ view: { billable: !entry.billable }, server: { billable: !entry.billable } });
    },
  };
}

type Editing = ReturnType<typeof fieldEdits> & { setError?: (message: string | null) => void };

type DescriptionProps = { entry: Pick<Fields, "description">; editing: Pick<Editing, "change" | "setError">; className: string; inputClassName: string };

export function DescriptionField({ entry, editing, className, inputClassName }: DescriptionProps) {
  return (
    <InlineEdit
      label="Edit description"
      value={entry.description}
      maxLength={MAX_DESCRIPTION_LENGTH}
      onError={editing.setError}
      commit={(text) => {
        editing.change({ view: { description: text.trim() }, server: { description: text } });
        return null;
      }}
      className={className}
      inputClassName={inputClassName}
    >
      {entry.description || <span className="text-muted-foreground">(no description)</span>}
    </InlineEdit>
  );
}

/** The description, project and tags of an entry, finished or running, each edited in place. */
export function EntryFields({ entry, editing }: { entry: Fields; editing: Editing }) {
  return (
    <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 @[560px]:col-span-1">
      <DescriptionField entry={entry} editing={editing} className="min-w-32 flex-1 truncate text-left @[1080px]:min-w-48" inputClassName="min-w-32 flex-1" />
      <div className="flex w-full min-w-0 flex-wrap items-center gap-1 @[900px]:w-auto @[900px]:flex-nowrap">
        <div className="max-w-full min-w-0 @[900px]:w-60 @[1080px]:w-66">
          <ProjectPicker variant="row" value={entry.project} onChange={(project: ProjectOption | null) => editing.pick({ project })} />
        </div>
        <div className="max-w-full min-w-0 @[900px]:w-40">
          <TagPicker variant="row" value={entry.tags} onChange={(tags) => editing.pick({ tags })} />
        </div>
      </div>
    </div>
  );
}

export function BillableMark({ billable, onToggle }: { billable: boolean; onToggle: () => void }) {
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
