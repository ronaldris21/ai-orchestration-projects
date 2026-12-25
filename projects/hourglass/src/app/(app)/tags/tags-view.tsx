"use client";

import { useRef } from "react";
import { AddNameForm } from "@/components/catalog/add-name-form";
import { CatalogCard, NameTable } from "@/components/catalog/catalog-card";
import { CatalogEmpty } from "@/components/catalog/catalog-empty";
import { CatalogToolbar } from "@/components/catalog/catalog-toolbar";
import { EditableName } from "@/components/catalog/editable-name";
import { RowActions } from "@/components/catalog/row-actions";
import { useCatalogRow } from "@/components/catalog/use-catalog-row";
import { useListFilters } from "@/components/catalog/use-list-filters";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import type { TagStatus } from "@/server/tags";
import { addTagAction, archiveTagAction, renameTagAction, restoreTagAction } from "./actions";

export type TagRowData = { id: string; name: string; archived: boolean };

type Props = { tags: TagRowData[]; status: TagStatus; search: string; canManage: boolean };

const NAME_MAX = 100;

/** Tags page: status filter, search, inline add, rename in place, archive/restore. Members can add but not change. */
export function TagsView({ tags, status, search, canManage }: Props) {
  const filters = useListFilters(search);
  const addRef = useRef<HTMLInputElement>(null);

  return (
    <PageContainer>
      <PageHeader title="Tags" />
      <CatalogToolbar noun="tags" status={status} filters={filters}>
        <AddNameForm noun="tag" add={addTagAction} inputRef={addRef} maxLength={NAME_MAX} />
      </CatalogToolbar>
      {!canManage && <p className="-mt-3 text-sm text-muted-foreground">Only workspace owners and admins can rename or archive tags.</p>}

      {tags.length === 0 ? (
        <CatalogEmpty
          noun="tags"
          status={status}
          search={search}
          filters={filters}
          first={{
            description: "Tags label work that cuts across projects, like meetings or bug fixes.",
            action: <Button onClick={() => addRef.current?.focus()}>Add your first tag</Button>,
          }}
        />
      ) : (
        <CatalogCard>
          <NameTable canManage={canManage}>
            {tags.map((t) => (
              <TagRow key={t.id} tag={t} canManage={canManage} showArchivedBadge={status === "all"} />
            ))}
          </NameTable>
        </CatalogCard>
      )}
    </PageContainer>
  );
}

function TagRow({ tag, canManage, showArchivedBadge }: { tag: TagRowData; canManage: boolean; showArchivedBadge: boolean }) {
  const row = useCatalogRow(tag.name, (draft) => renameTagAction(tag.id, draft));

  return (
    <TableRow data-testid="tag-row" aria-busy={row.pending || undefined}>
      <TableCell className="px-4 py-1.5">
        <EditableName row={row} name={tag.name} inputLabel="Tag name" maxLength={NAME_MAX} archivedBadge={showArchivedBadge && tag.archived} />
      </TableCell>
      {canManage && (
        <TableCell className="px-4 py-1.5">
          <RowActions
            name={tag.name}
            archived={tag.archived}
            editing={row.editing}
            editLabel="Rename"
            onEdit={row.start}
            onArchive={() => row.run({ tried: `archive ${tag.name}`, done: `${tag.name} was archived` }, () => archiveTagAction(tag.id))}
            onRestore={() => row.run({ tried: `restore ${tag.name}`, done: `${tag.name} was restored` }, () => restoreTagAction(tag.id))}
            pencilRef={row.pencilRef}
          />
        </TableCell>
      )}
    </TableRow>
  );
}
