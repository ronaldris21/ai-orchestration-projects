"use client";

import { useRef } from "react";
import { AddedNotice, useAddedElsewhere } from "@/components/catalog/added-notice";
import { AddNameForm } from "@/components/catalog/add-name-form";
import { CatalogCard, NameTable } from "@/components/catalog/catalog-card";
import { CatalogEmpty } from "@/components/catalog/catalog-empty";
import { CatalogPager, type PageInfo } from "@/components/catalog/catalog-pager";
import { CatalogToolbar } from "@/components/catalog/catalog-toolbar";
import { EditableName } from "@/components/catalog/editable-name";
import { RowActions } from "@/components/catalog/row-actions";
import { useCatalogRow } from "@/components/catalog/use-catalog-row";
import { useListFilters } from "@/components/catalog/use-list-filters";
import { useListFocus, type ListFocus } from "@/components/catalog/use-list-focus";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import type { TagStatus } from "@/server/tags";
import { addTagAction, archiveTagAction, renameTagAction, restoreTagAction } from "./actions";

export type TagRowData = { id: string; name: string; archived: boolean };

type Props = { tags: TagRowData[]; list: PageInfo; status: TagStatus; search: string; canManage: boolean };

const NAME_MAX = 100;

/** Tags page: status filter, search, inline add, rename in place, archive/restore. Members can add but not change. */
export function TagsView({ tags, list, status, search, canManage }: Props) {
  const filters = useListFilters(search, list.page);
  const addRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const focus = useListFocus(tags, `${status}|${search}`, searchRef);
  const added = useAddedElsewhere(tags);

  return (
    <PageContainer>
      <PageHeader title="Tags" />
      <CatalogToolbar noun="tags" status={status} filters={filters} searchRef={searchRef}>
        <AddNameForm noun="tag" add={addTagAction} inputRef={addRef} maxLength={NAME_MAX} onAdded={added.note} />
      </CatalogToolbar>
      {!canManage && <p className="-mt-3 text-sm text-muted-foreground">Only workspace owners and admins can rename or archive tags.</p>}
      <AddedNotice name={added.elsewhere} show={filters.show} />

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
              <TagRow key={t.id} tag={t} canManage={canManage} underAll={status === "all"} focus={focus} />
            ))}
          </NameTable>
        </CatalogCard>
      )}
      <CatalogPager list={list} />
    </PageContainer>
  );
}

/** `underAll`: the list shows archived rows too, so an archived one says so and archiving moves none. */
type RowProps = { tag: TagRowData; canManage: boolean; underAll: boolean; focus: ListFocus };

function TagRow({ tag, canManage, underAll, focus }: RowProps) {
  const row = useCatalogRow(tag.name, (draft) => renameTagAction(tag.id, draft));

  return (
    <TableRow data-testid="tag-row" data-item-id={tag.id} aria-busy={row.pending || undefined}>
      <TableCell className="px-4 py-1.5">
        <EditableName row={row} name={tag.name} inputLabel="Tag name" maxLength={NAME_MAX} archivedBadge={underAll && tag.archived} />
      </TableCell>
      {canManage && (
        <TableCell className="px-4 py-1.5">
          <RowActions
            name={tag.name}
            archived={tag.archived}
            editing={row.editing}
            editLabel="Rename"
            onEdit={row.start}
            onArchive={() => row.run({ tried: `archive ${tag.name}`, done: `${tag.name} was archived` }, () => focus.leave(tag.id, () => archiveTagAction(tag.id), underAll))}
            onRestore={() => row.run({ tried: `restore ${tag.name}`, done: `${tag.name} was restored` }, () => focus.leave(tag.id, () => restoreTagAction(tag.id), underAll))}
            pencilRef={row.pencilRef}
          />
        </TableCell>
      )}
    </TableRow>
  );
}
