"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  addClientAction,
  archiveClientAction,
  deleteClientAction,
  renameClientAction,
  restoreClientAction,
  undoArchiveClientAction,
} from "@/app/(app)/clients/actions";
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
import { ClientToasts, useClientToasts } from "@/components/clients/client-toast";
import { PageContainer, PageHeader } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { TableCell, TableRow } from "@/components/ui/table";
import { actionFailure, failureText, loginHref, type ActionFailure } from "@/lib/action-failure";
import type { ArchiveStatus } from "@/server/catalog-common";

export type ClientRowData = { id: string; name: string; archived: boolean; activeProjects: number };

type Props = { clients: ClientRowData[]; list: PageInfo; status: ArchiveStatus; search: string; canManage: boolean };

const plural = (n: number) => `${n} project${n === 1 ? "" : "s"}`;

type Focus = (() => boolean) | undefined;

/**
 * Called when a request is sent. If the person sent it with the keyboard (or a screen reader), returns a function that
 * says whether they have pressed nothing since, so focus is still ours to move when the answer arrives.
 */
function useKeyboardFocus(): () => Focus {
  const input = useRef({ presses: 0, keyboard: false });
  useEffect(() => {
    const note = (e: Event) => {
      // A click with no pointer behind it is a screen reader's. Any other click follows a press already counted.
      if (e.type !== "click") input.current = { presses: input.current.presses + 1, keyboard: e.type === "keydown" };
      else if ((e as MouseEvent).detail === 0) input.current.keyboard = true;
    };
    const types = ["keydown", "pointerdown", "click"];
    for (const type of types) document.addEventListener(type, note, true);
    return () => types.forEach((type) => document.removeEventListener(type, note, true));
  }, []);
  return useCallback(() => {
    const { presses, keyboard } = input.current;
    return keyboard ? () => input.current.presses === presses : undefined;
  }, []);
}

const loginLink = (failure: ActionFailure) =>
  failure === "signed-out" ? { href: loginHref("/clients"), label: "Log in in a new tab", newTab: true } : undefined;

type Claim = { stamp: string; count: number };
type Toaster = ReturnType<typeof useClientToasts>;
/** The restored client whose row takes focus, after an Undo by keyboard. */
type Returned = { id: string; still: Focus };

/**
 * Sends an Undo. `request` is the list's claim on focus, made at a keyboard press: a row that comes back onto another
 * page has nothing to take focus itself, so the list's hook moves it to the search box.
 */
async function sendUndo(id: string, claim: Claim, request: ReturnType<ListFocus["returning"]> | undefined) {
  const r = await undoArchiveClientAction(id, claim).catch(actionFailure);
  if (typeof r !== "string" && r.ok) request?.answered();
  else request?.cancel();
  return r;
}

function useUndoArchive({ notify, settle }: Toaster, byKeyboard: () => Focus, returning: ListFocus["returning"]) {
  const undoing = useRef(new Set<string>()); // the stamps of the Undos in flight
  const [returned, setReturned] = useState<Returned | null>(null);

  /** `unconfirmed`: an earlier press got no answer that tells whether it restored the client. */
  async function undoArchive(client: ClientRowData, claim: Claim, unconfirmed = false) {
    // A double click would send a second Undo, whose refusal would replace the success message.
    if (undoing.current.has(claim.stamp)) return;
    undoing.current.add(claim.stamp);
    const focus = byKeyboard();
    const r = await sendUndo(client.id, claim, focus && returning(client.id)).finally(() => undoing.current.delete(claim.stamp));
    const about = { clientId: client.id, kind: "error" as const };
    if (typeof r === "string") {
      const text = failureText(r, { tried: `undo archiving ${client.name}`, done: `archiving ${client.name} was undone` });
      // A page from before a deploy can never send it.
      if (r === "outdated") {
        settle(client.id);
        return notify({ ...about, text });
      }
      const again = () => void undoArchive(client, claim, unconfirmed || r !== "signed-out");
      return notify({ ...about, text, undo: again, link: loginLink(r), kept: true, focusUndo: focus });
    }
    settle(client.id);
    if (!r.ok) {
      const text = unconfirmed ? `The earlier Undo of archiving ${client.name} may have gone through: check the list.` : r.message;
      return notify({ ...about, text });
    }
    setReturned({ id: client.id, still: focus });
    const text = r.restored > 0 ? `Restored ${client.name} and its ${plural(r.restored)}.` : `Restored ${client.name}.`;
    notify({ clientId: client.id, kind: "info", text });
  }

  return { undoArchive, returned };
}

function archiveQuestion(client: ClientRowData, run: ConfirmRequest["run"]): ConfirmRequest {
  const n = client.activeProjects;
  const projects =
    n > 0 ? `${client.name} has ${n} active project${n === 1 ? "" : "s"}. Archiving the client archives them too.` : `${client.name} has no active projects.`;
  return {
    title: `Archive "${client.name}"?`,
    description: `${projects} Time entries are not changed, and you can undo this right after.`,
    confirmLabel: n > 0 ? "Archive client and projects" : "Archive client",
    tone: "default",
    errorTestId: "archive-client-error",
    run,
  };
}

/** Why an archive or a restore did not happen, as far as anyone can tell. */
type Problem = { text: string; link?: ReturnType<typeof loginLink> };

/** Archive with its question and Undo, and restore: the actions on a client that answer with a notice. */
function useClientArchiving(focusList: ListFocus, status: ArchiveStatus) {
  const [confirming, setConfirming] = useState<ConfirmRequest | null>(null);
  const toaster = useClientToasts();
  const { notify, settle } = toaster;
  const byKeyboard = useKeyboardFocus();
  const { undoArchive, returned } = useUndoArchive(toaster, byKeyboard, focusList.returning);

  /** Archives the client with its active projects. Resolves to what went wrong, or null once it is done. */
  async function archive(client: ClientRowData): Promise<Problem | null> {
    const focus = byKeyboard();
    const r = await archiveClientAction(client.id, client.activeProjects).catch(actionFailure);
    if (typeof r === "string") {
      return { text: failureText(r, { tried: `archive ${client.name}`, done: `${client.name} was archived` }), link: loginLink(r) };
    }
    if (!r.ok) {
      // The count moved since the page was drawn: ask again with the live one.
      if (r.activeProjects !== undefined) ask({ ...client, activeProjects: r.activeProjects });
      return { text: r.message };
    }
    const n = r.projects;
    notify({
      clientId: client.id,
      kind: "info",
      text: n > 0 ? `Archived ${client.name} and ${plural(n)}.` : `Archived ${client.name}.`,
      undo: () => void undoArchive(client, { stamp: r.stamp, count: n }),
      focusUndo: focus,
    });
    return null;
  }

  function ask(client: ClientRowData) {
    setConfirming(archiveQuestion(client, async () => (await archive(client))?.text ?? null));
  }

  async function archiveFromMenu(client: ClientRowData) {
    if (client.activeProjects > 0) return ask(client);
    const problem = await archive(client);
    if (problem) notify({ clientId: client.id, kind: "error", ...problem });
  }

  async function restore(client: ClientRowData) {
    const r = await focusList.leave(client.id, () => restoreClientAction(client.id), status === "all").catch(actionFailure);
    const about = { clientId: client.id, kind: "error" as const };
    if (typeof r === "string") {
      const text = failureText(r, { tried: `restore ${client.name}`, done: `${client.name} was restored` });
      return notify({ ...about, text, link: loginLink(r) });
    }
    if (!r.ok) return notify({ ...about, text: r.message });
    settle(client.id);
    const done = { clientId: client.id, kind: "info" as const };
    if (r.archivedProjects === 0) return notify({ ...done, text: `${client.name} restored.` });
    notify({
      ...done,
      text: `${client.name} restored. Its archived projects stay archived.`,
      link: { href: "/projects?status=archived", label: "View archived projects" },
    });
  }

  return { confirming, setConfirming, toasts: toaster.toasts, dismiss: toaster.dismiss, returned, archiveFromMenu, restore };
}

/** Clients page: filter, search, inline add, rename in place, archive/restore/delete. Members get a read-only list. */
export function ClientsView({ clients, list, status, search, canManage }: Props) {
  const filters = useListFilters(search, list);
  const addRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const focus = useListFocus(clients, `${status}|${search}`, searchRef);
  const added = useAddedElsewhere(clients);
  const { confirming, setConfirming, toasts, dismiss, returned, archiveFromMenu, restore } = useClientArchiving(focus, status);

  return (
    <PageContainer>
      <PageHeader title="Clients" />
      <CatalogToolbar noun="clients" status={status} filters={filters} searchRef={searchRef}>
        {canManage && <AddNameForm noun="client" add={addClientAction} inputRef={addRef} onAdded={added.note} />}
      </CatalogToolbar>
      {!canManage && <p className="-mt-3 text-sm text-muted-foreground">Only workspace owners and admins can add or change clients.</p>}
      <AddedNotice name={added.elsewhere} show={filters.show} />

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
              <ClientRow
                key={c.id}
                client={c}
                canManage={canManage}
                showArchivedTag={status === "all"}
                takeFocus={returned?.id === c.id ? returned.still : undefined}
                onArchive={archiveFromMenu}
                onRestore={restore}
                onDelete={() => focus.leave(c.id, () => deleteClientAction(c.id))}
              />
            ))}
          </NameTable>
        </CatalogCard>
      )}
      <CatalogPager list={list} />
      <ConfirmDialog request={confirming} onClose={() => setConfirming(null)} />
      <ClientToasts toasts={toasts} held={confirming !== null} onDismiss={dismiss} />
    </PageContainer>
  );
}

type RowProps = {
  client: ClientRowData;
  canManage: boolean;
  showArchivedTag: boolean;
  takeFocus: Focus;
  onArchive: (client: ClientRowData) => void;
  onRestore: (client: ClientRowData) => void;
  onDelete: () => ReturnType<typeof deleteClientAction>;
};

function ClientRow({ client, canManage, showArchivedTag, takeFocus, onArchive, onRestore, onDelete }: RowProps) {
  const row = useCatalogRow(client.name, (draft) => renameClientAction(client.id, draft));
  const moreRef = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState<ConfirmRequest | null>(null);
  useEffect(() => {
    if (!client.archived && takeFocus?.()) moreRef.current?.focus();
  }, [client.archived, takeFocus]);

  function askDelete() {
    setDeleting({
      title: `Delete "${client.name}" permanently?`,
      description: "This can't be undone.",
      confirmLabel: "Delete client",
      run: async () => {
        const r = await onDelete();
        return r.ok ? null : r.message;
      },
    });
  }

  return (
    <TableRow data-testid="client-row" data-item-id={client.id} aria-busy={row.pending || undefined}>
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
