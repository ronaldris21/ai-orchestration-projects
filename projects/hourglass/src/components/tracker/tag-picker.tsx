"use client";

import { Tag } from "lucide-react";
import { useEffect, useRef } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { usePickerCatalog } from "./picker-catalog";
import { createCandidate, filterTags } from "./picker-options";
import { PickerPanel, usePickerSearch, type PanelRow } from "./picker-panel";
import { pickerTrigger } from "./picker-trigger";
import type { TagRef } from "./picker-types";

const VISIBLE_CHIPS = 2;

type Props = {
  value: readonly TagRef[];
  /** The full tag list after a tag was checked, unchecked or created. */
  onChange: (tags: TagRef[]) => void;
  /** `bar` is an icon button with a count; `row` shows the chips themselves. */
  variant?: "bar" | "row";
  disabled?: boolean;
};

/** A multi-select popover with a search box and checkboxes. Keyboard: type, arrows, Enter toggles, Escape closes. */
export function TagPicker({ value, onChange, variant = "bar", disabled }: Props) {
  const names = value.map((t) => t.name).join(", ");
  // A create answers later, maybe after the popover closed. It adds to the tags of then, not of the press (CLK-433).
  const latest = useRef({ value, onChange });
  useEffect(() => {
    latest.current = { value, onChange };
  });
  return (
    <Popover>
      <PopoverTrigger
        disabled={disabled}
        data-testid="tag-picker"
        aria-label={value.length ? `Tags: ${names}. Change` : "Tags: none. Choose"}
        title={value.length ? names : "Choose tags"}
        className={pickerTrigger(variant, !value.length, "shrink-0")}
      >
        <Tag className="size-4 shrink-0" aria-hidden />
        {variant === "bar" ? <span className={value.length ? "tabular-nums" : undefined}>{value.length || "Tags"}</span> : <TagChips tags={value} />}
      </PopoverTrigger>
      <PopoverContent className="w-72" aria-label="Choose tags">
        <TagChooser value={value} onChange={onChange} onCreated={(tag) => latest.current.onChange([...latest.current.value, tag])} />
      </PopoverContent>
    </Popover>
  );
}

/**
 * The chips of an entry's tags; beyond the first few they collapse into "+N". In a row narrower than 900px only the
 * first chip stays, so it keeps its own words instead of every chip squeezing down to a letter.
 */
export function TagChips({ tags }: { tags: readonly TagRef[] }) {
  if (tags.length === 0) return <span className="sr-only">Tags</span>;
  const hiddenNarrow = tags.length - 1;
  const hiddenWide = tags.length - VISIBLE_CHIPS;
  return (
    <span data-testid="tag-chips" className="flex min-w-0 items-center gap-1">
      {tags.slice(0, VISIBLE_CHIPS).map((t, i) => (
        <span key={t.id} data-testid="tag-chip" className={cn("max-w-28 truncate rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground", i > 0 && "hidden @[900px]:block")}>
          {t.name}
        </span>
      ))}
      {hiddenNarrow > 0 && <span className="text-xs text-muted-foreground @[900px]:hidden">+{hiddenNarrow}</span>}
      {hiddenWide > 0 && <span className="hidden text-xs text-muted-foreground @[900px]:inline">+{hiddenWide}</span>}
    </span>
  );
}

type ChooserProps = { value: readonly TagRef[]; onChange: (tags: TagRef[]) => void; onCreated: (tag: TagRef) => void };

function TagChooser({ value, onChange, onCreated }: ChooserProps) {
  const catalog = usePickerCatalog();
  const search = usePickerSearch(catalog.createTag, onCreated);
  const offered = [...catalog.tags, ...value.filter((v) => !catalog.tags.some((t) => t.id === v.id))];
  const chosen = new Set(value.map((t) => t.id));
  const toggle = (tag: TagRef) => onChange(chosen.has(tag.id) ? value.filter((t) => t.id !== tag.id) : [...value, tag]);

  const rows: PanelRow[] = filterTags(offered, search.query).map((tag) => ({
    key: tag.id,
    selected: chosen.has(tag.id),
    onSelect: () => toggle(tag),
    content: <span className="truncate">{tag.name}</span>,
  }));
  const name = createCandidate(search.query, offered);
  if (name) rows.push({ key: "create", onSelect: () => void search.create(name), content: <span className="truncate font-medium text-primary">+ Create tag &ldquo;{name}&rdquo;</span> });

  return (
    <PickerPanel
      label="Search tags"
      placeholder="Search tags"
      query={search.query}
      onQuery={search.setQuery}
      rows={rows}
      multiple
      empty="No tags yet. Type a name to create one."
      error={search.error}
    />
  );
}
