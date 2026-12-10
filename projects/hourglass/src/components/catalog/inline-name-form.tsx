"use client";

import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldError, Input } from "@/components/ui/input";
import type { CatalogRow } from "./use-catalog-row";

type Props = { row: CatalogRow; label: string; maxLength?: number };

/** The rename form that replaces a row's name: Enter saves, Esc cancels, the error shows under the field. */
export function InlineNameForm({ row, label, maxLength }: Props) {
  const errorId = `${label.toLowerCase().replace(/\W+/g, "-")}-error`;
  return (
    <div className="flex flex-col gap-1">
      <form
        className="flex items-center gap-1"
        aria-busy={row.pending || undefined}
        onSubmit={(e) => {
          e.preventDefault();
          row.save();
        }}
      >
        <Input
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          aria-label={label}
          maxLength={maxLength}
          value={row.draft}
          onChange={(e) => row.change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") row.cancel();
          }}
          aria-invalid={row.error ? true : undefined}
          aria-describedby={row.error ? errorId : undefined}
          className="h-8 min-w-60 max-w-sm"
        />
        <Button type="submit" variant="ghost" size="icon" aria-label="Save name" pending={row.pending}>
          <Check />
        </Button>
        <Button type="button" variant="ghost" size="icon" aria-label="Cancel rename" onClick={row.cancel}>
          <X />
        </Button>
      </form>
      <FieldError id={errorId} message={row.error} />
    </div>
  );
}
