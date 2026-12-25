"use client";

import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { CreateResult } from "@/app/(app)/tracker/picker-actions";
import { cn } from "@/lib/utils";
import { useRowHold } from "./row-hold";

export type PanelRow = {
  key: string;
  /** Shown above this row, where a new group starts. */
  heading?: string;
  /** Marks the row as chosen (aria-selected); a multi-select panel also draws a checkbox. */
  selected?: boolean;
  content: React.ReactNode;
  onSelect: () => void;
};

type Props = {
  label: string;
  placeholder: string;
  query: string;
  onQuery: (query: string) => void;
  rows: PanelRow[];
  multiple?: boolean;
  empty: string;
  error?: string | null;
};

/**
 * The body of a picker popover: a search box and a list that is driven from the keyboard while focus stays in the box
 * (the ARIA combobox pattern). Arrow keys move the highlight, Enter chooses it, Escape is left to the popover.
 */
export function PickerPanel({ label, placeholder, query, onQuery, rows, multiple = false, empty, error }: Props) {
  useRowHold(true); // mounted while the picker is open
  const listId = useId();
  const [active, setActive] = useState(0);
  const activeRow = useRef<HTMLLIElement>(null);
  const current = Math.min(active, Math.max(rows.length - 1, 0));
  const optionId = (key: string) => `${listId}-${key}`;

  useEffect(() => {
    activeRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [current, rows.length]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((current + step + rows.length) % rows.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      rows[current]?.onSelect();
    }
  };

  const activeKey = rows[current]?.key;
  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b px-3">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          type="text"
          role="combobox"
          aria-label={label}
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={activeKey ? optionId(activeKey) : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          value={query}
          onChange={(e) => {
            onQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      {error && (
        <p role="alert" className="border-b px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      <ul id={listId} role="listbox" aria-label={label} aria-multiselectable={multiple || undefined} className="max-h-64 overflow-y-auto p-1">
        {rows.length === 0 && <li role="presentation" className="px-2 py-3 text-center text-sm text-muted-foreground">{empty}</li>}
        {rows.map((row, i) => (
          <PanelOption key={row.key} id={optionId(row.key)} row={row} active={i === current} multiple={multiple} refForActive={i === current ? activeRow : undefined} onActivate={() => setActive(i)} />
        ))}
      </ul>
    </div>
  );
}

type OptionProps = { id: string; row: PanelRow; active: boolean; multiple: boolean; refForActive?: React.Ref<HTMLLIElement>; onActivate: () => void };

function PanelOption({ id, row, active, multiple, refForActive, onActivate }: OptionProps) {
  return (
    <>
      {row.heading && (
        <li role="presentation" className="truncate px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground first:pt-1">
          {row.heading}
        </li>
      )}
      <li
        ref={refForActive}
        id={id}
        role="option"
        aria-selected={row.selected ?? false}
        data-active={active || undefined}
        onMouseMove={onActivate}
        onMouseDown={(e) => e.preventDefault()}
        onClick={row.onSelect}
        className={cn("flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm", active && "bg-accent text-accent-foreground")}
      >
        {multiple && (
          <span aria-hidden className={cn("flex size-4 shrink-0 items-center justify-center rounded-sm border border-input text-[10px] leading-none", row.selected && "border-primary bg-primary text-primary-foreground")}>
            {row.selected ? "✓" : null}
          </span>
        )}
        {row.content}
      </li>
    </>
  );
}

/** The search text of a picker and the "+ Create" step: one create at a time, a failure shown until the text changes. */
export function usePickerSearch<T>(create: (name: string) => Promise<CreateResult<T>>, onCreated: (value: T) => void) {
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  return {
    query,
    error,
    setQuery: (q: string) => {
      setQuery(q);
      setError(null);
    },
    create: async (name: string) => {
      if (busy.current) return;
      busy.current = true;
      const r = await create(name);
      busy.current = false;
      if (!r.ok) return setError(r.error);
      setQuery((typed) => (typed.trim() === name ? "" : typed));
      onCreated(r.value);
    },
  };
}
