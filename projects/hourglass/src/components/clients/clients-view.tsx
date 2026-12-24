"use client";

import { useCallback, useRef, useState } from "react";
import {
  addClientAction,
  archiveClientAction,
  deleteClientAction,
  renameClientAction,
  restoreClientAction,
  undoArchiveClientAction,
} from "@/app/(app)/clients/actions";
import { AddNameForm } from "@/components/catalog/add-name-form";
import { CatalogCard, NameTable } from "@/components/catalog/catalog-card";
import { CatalogEmpty } from "@/components/catalog/catalog-empty";
import { CatalogToolbar } from "@/components/catalog/catalog-toolbar";
import { EditableName } from "@/components/catalog/editable-name";
import { RowActions } from "@/components/catalog/row-actions";
import { useCatalogRow } from "@/components/catalog/use-catalog-row";
import { useListFilters } from "@/components/catalog/use-list-filters";
import { ClientToast, type ClientToastData } from "@/components/clients/client-toast";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { TableCell, TableRow } from "@/components/ui/table";
import type { ArchiveStatus } from "@/server/catalog-common";

export type ClientRowData = { id: string; name: string; archived: boolean; activeProjects: number };

type Props = { clients: ClientRowData[]; status: ArchiveStatus; search: string; canManage: boolean };

const plural = (n: number) => `${n} project${n === 1 ? "" : "s"}`;

/** Archive with its question and Undo, and restore: the actions on a client that answer with a notice. */
function useClientArchiving() {
  const [confirming, setConfirming] = useState<ConfirmRequest | null>(null);
  const [toast, setToast] = useState<ClientToastData | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);
  const notify = (t: Omit<ClientToastData, "key">) => setToast({ ...t, key: Date.now() });
  const undoing = useRef<string | null>(null); // the stamp of the Undo in flight

  async function undoArchive(client: ClientRowData, claim: { stamp: string; count: number }) {
    // A double click would send a second Undo, whose refusal would replace the success message.
    if (undoing.current === claim.stamp) return;
    undoing.current = claim.stamp;
    const r = await undoArchiveClientAction(client.id, claim).finally(() => (undoing.current = null));
    if (!r.ok) return notify({ kind: "error", text: r.message });
    const text = r.restored > 0 ? `Restored ${client.name} and its ${plural(r.restored)}.` : `Restored ${client.name}.`;
    notify({ kind: "info", text });
  }

  /** Archives the client with its active projects. Resolves to a refusal message, or null once it is done. */
  async function archive(client: ClientRowData): Promise<string | null> {
    const r = await archiveClientAction(client.id, client.activeProjects);
    if (!r.ok) {
      // The count moved since the page was drawn: ask again with the live one.
      if (r.activeProjects !== undefined) setConfirming(archiveQuestion({ ...client, activeProjects: r.activeProjects }));
      return r.message;
    }
    const n = r.projects;
    notify({
      kind: "info",
      text: n > 0 ? `Archived ${client.name} and ${plural(n)}.` : `Archived ${client.name}.`,
      undo: () => void undoArchive(client, { stamp: r.stamp, count: n }),
    });
    return null;
  }

  function archiveQuestion(client: ClientRowData): ConfirmRequest {
    return {
      title: `Archive "${client.name}"?`,
      description: `${client.name} has ${client.activeProjects} active project${client.activeProjects === 1 ? "" : "s"}. Archiving the client archives them too. Time entries are not changed, and you can undo this right after.`,
      confirmLabel: "Archive client and projects",
      tone: "default",
      errorTestId: "archive-client-error",
      run: () => archive(client),
    };
  }

  async function archiveFromMenu(client: ClientRowData) {
    if (client.activeProjects === 0) {
      const refusal = await archive(client);
      if (refusal) notify({ kind: "error", text: refusal });
      return;
    }
    setConfirming(archiveQuestion(client));
  }

  async function restore(client: ClientRowData) {
    const r = await restoreClientAction(client.id);
    if (!r.ok) return notify({ kind: "error", text: r.message });
    notify({
      kind: "info",
      text: `${client.name} restored. Its archived projects stay archived.`,
      link: { href: "/projects?status=archived", label: "View archived projects" },
    });
  }

  return { confirming, setConfirming, toast, dismissToast, archiveFromMenu, restore };
}

/** Clients page: filter, search, inline add, rename in place, archive/restore/delete. Members get a read-only list. */
export function ClientsView({ clients, status, search, canManage }: Props) {
  const filters = useListFilters(search);
  const addRef = useRef<HTMLInputElement>(null);
  const { confirming, setConfirming, toast, dismissToast, archiveFromMenu, restore } = useClientArchiving();

  return (
    <PageContainer>
      <PageHeader title="Clients" />
      <CatalogToolbar noun="clients" status={status} filters={filters}>
        {canManage && <AddNameForm noun="client" add={addClientAction} inputRef={addRef} />}
      </CatalogToolbar>
      {!canManage && <p className="-mt-3 text-sm text-muted-foreground">Only workspace owners and admins can add or change clients.</p>}

      {clients.length === 0 ? (
        <CatalogEmpty
          noun="clients"
          status={status}
          search={search}
          filters={filters}
          first={{
            description: canManage ? "Add the people or companies you work for, then group projects under them." : "An owner or admin of this workspace can add clients.",
            action: canManage ? <Button onClick={() => addRef.current?.focus()}>Add your first client</Button> : undefined,
          }}
        />
      ) : (
        <CatalogCard>
          <NameTable canManage={canManage}>
            {clients.map((c) => (
              <ClientRow key={c.id} client={c} canManage={canManage} showArchivedTag={status === "all"} onArchive={archiveFromMenu} onRestore={restore} />
            ))}
          </NameTable>
        </CatalogCard>
      )}
      <ConfirmDialog request={confirming} onClose={() => setConfirming(null)} />
      {toast && <ClientToast toast={toast} onDismiss={dismissToast} />}
    </PageContainer>
  );
}

type RowProps = {
  client: ClientRowData;
  canManage: boolean;
  showArchivedTag: boolean;
  onArchive: (client: ClientRowData) => void;
  onRestore: (client: ClientRowData) => void;
};

function ClientRow({ client, canManage, showArchivedTag, onArchive, onRestore }: RowProps) {
  const row = useCatalogRow(client.name, (draft) => renameClientAction(client.id, draft));
  const moreRef = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState<ConfirmRequest | null>(null);

  function askDelete() {
    setDeleting({
      title: `Delete "${client.name}" permanently?`,
      description: "This can't be undone.",
      confirmLabel: "Delete client",
      run: async () => {
        const r = await deleteClientAction(client.id);
        return r.ok ? null : r.message;
      },
    });
  }

  return (
    <TableRow data-testid="client-row" aria-busy={row.pending || undefined}>
      <TableCell className="px-4 py-1.5">
        <EditableName row={row} name={client.name} inputLabel="Client name" archivedBadge={showArchivedTag && client.archived} />
      </TableCell>
      {canManage && (
        <TableCell className="px-4 py-1.5">
          <RowActions
            name={client.name}
            archived={client.archived}
            editing={row.editing}
            editLabel="Rename"
            onEdit={row.start}
            onArchive={() => onArchive(client)}
            onRestore={() => onRestore(client)}
            onDelete={askDelete}
            pencilRef={row.pencilRef}
            moreRef={moreRef}
          />
          <ConfirmDialog request={deleting} onClose={() => setDeleting(null)} returnFocus={moreRef} />
        </TableCell>
      )}
    </TableRow>
  );
}
