"use client";

import { Badge } from "@/components/ui/badge";
import { FieldError } from "@/components/ui/input";
import { InlineNameForm } from "./inline-name-form";
import type { CatalogRow } from "./use-catalog-row";

type Props = { row: CatalogRow; name: string; inputLabel: string; maxLength?: number; archivedBadge: boolean };

/** A catalog row's name cell: the name (with an "Archived" badge on the All list) or its rename form. */
export function EditableName({ row, name, inputLabel, maxLength, archivedBadge }: Props) {
  if (row.editing) return <InlineNameForm row={row} label={inputLabel} maxLength={maxLength} />;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
        <span className="truncate" title={name}>
          {name}
        </span>
        {archivedBadge && <Badge>Archived</Badge>}
      </span>
      <FieldError message={row.error} />
    </div>
  );
}
