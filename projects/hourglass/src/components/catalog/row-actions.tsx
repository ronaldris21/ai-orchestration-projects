"use client";

import { MoreVertical, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

type Props = {
  name: string;
  archived: boolean;
  /** The pencil is hidden on archived rows and while the row is being renamed. */
  editing?: boolean;
  editLabel: "Rename" | "Edit";
  onEdit: () => void;
  /** Also list the edit action in the menu (Projects does). */
  editInMenu?: boolean;
  onArchive: () => void;
  onRestore: () => void;
  /** Archived rows offer Delete when this is given. */
  onDelete?: () => void;
  /** For a list that drops the pencil on a narrow screen and leaves the edit in the menu. */
  pencilClassName?: string;
  pencilRef?: React.Ref<HTMLButtonElement>;
  moreRef?: React.Ref<HTMLButtonElement>;
};

/** The right-hand end of a catalog row: a pencil for the common edit and a three-dot menu for the rest. */
export function RowActions({ name, archived, editing, editLabel, onEdit, editInMenu, onArchive, onRestore, onDelete, pencilClassName, pencilRef, moreRef }: Props) {
  return (
    <div className="flex items-center justify-end gap-2">
      {!editing && !archived && (
        <Button ref={pencilRef} variant="ghost" size="icon" aria-label={`${editLabel} ${name}`} onClick={onEdit} className={cn("text-muted-foreground hover:text-foreground", pencilClassName)}>
          <Pencil />
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button ref={moreRef} variant="ghost" size="icon" aria-label={`More actions for ${name}`} className="text-muted-foreground aria-expanded:text-foreground hover:text-foreground" />}>
          <MoreVertical />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {archived ? (
            <>
              <DropdownMenuItem onClick={onRestore}>Restore</DropdownMenuItem>
              {onDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={onDelete}>
                    Delete
                  </DropdownMenuItem>
                </>
              )}
            </>
          ) : (
            <>
              {editInMenu && <DropdownMenuItem onClick={onEdit}>Edit</DropdownMenuItem>}
              <DropdownMenuItem onClick={onArchive}>Archive</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
