"use client";

import { Button } from "@/components/ui/button";
import { MAX_DESCRIPTION_LENGTH } from "@/lib/text";
import { cn } from "@/lib/utils";
import { InlineEdit } from "./inline-edit";
import { applyPick, type PickChange } from "./picker-options";
import type { ProjectOption, ProjectRef, TagRef } from "./picker-types";
import { ProjectPicker } from "./project-picker";
import { TagPicker } from "./tag-picker";
import type { RowChange } from "./use-entry-actions";

type Fields = { description: string; billable: boolean; project: ProjectRef | null; tags: TagRef[] };

type Props = { entry: Fields; onChange: (change: RowChange) => void; onError?: (message: string | null) => void };

/** The description, project and tags of an entry, finished or running, each edited in place. */
export function EntryFields({ entry, onChange, onError }: Props) {
  const pick = (c: PickChange) => {
    const picked = applyPick(entry, c, false);
    if (picked) onChange({ view: picked.state, server: picked.patch });
  };
  return (
    <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 @[560px]:col-span-1">
      <InlineEdit
        label="Edit description"
        value={entry.description}
        maxLength={MAX_DESCRIPTION_LENGTH}
        onError={onError}
        commit={(text) => {
          onChange({ view: { description: text.trim() }, server: { description: text } });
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
