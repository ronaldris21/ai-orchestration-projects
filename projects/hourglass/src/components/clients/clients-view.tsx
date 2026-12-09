"use client";

import { Check, MoreVertical, Pencil, Search, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import {
  addClientAction,
  archiveClientAction,
  deleteClientAction,
  renameClientAction,
  restoreClientAction,
  undoArchiveClientAction,
  type ActionResult,
} from "@/app/(app)/clients/actions";
import { ArchiveClientDialog, type ArchiveTarget } from "@/components/clients/archive-client-dialog";
import { ClientToast, type ClientToastData } from "@/components/clients/client-toast";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ArchiveStatus } from "@/server/catalog-common";

export type ClientRowData = { id: string; name: string; archived: boolean; activeProjects: number };

type Props = { clients: ClientRowData[]; status: ArchiveStatus; search: string; canManage: boolean };

const STATUS_LABELS: Record<ArchiveStatus, string> = {
  active: "Show active",
  archived: "Show archived",
  all: "Show all",
};

/** Clients page: filter, search, inline add, rename in place, archive/restore. Members get a read-only list. */
export function ClientsView({ clients, status, search, canManage }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [query, setQuery] = useState(search);
  const [confirming, setConfirming] = useState<ArchiveTarget | null>(null);
  const [toast, setToast] = useState<ClientToastData | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);
  const notify = (t: Omit<ClientToastData, "key">) => setToast({ ...t, key: Date.now() });

  // Each update changes only the key it names and reads the rest from the live URL, so a debounced search firing
  // after a status change can't put the old status back.
  function navigate(next: { status?: ArchiveStatus; q?: string }) {
    const sp = new URLSearchParams(window.location.search);
    if (next.status !== undefined) {
      if (next.status === "active") sp.delete("status");
      else sp.set("status", next.status);
    }
    if (next.q !== undefined) {
      if (next.q.trim()) sp.set("q", next.q.trim());
      else sp.delete("q");
    }
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  // Debounced search: update the URL (and so the server-rendered list) 250 ms after typing stops.
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(searchTimer.current), []);
  function onSearchChange(value: string) {
    setQuery(value);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => navigate({ q: value }), 250);
  }

  const plural = (n: number) => `${n} project${n === 1 ? "" : "s"}`;

  async function undoArchive(client: ArchiveTarget, projectIds: string[]) {
    const r = await undoArchiveClientAction(client.id, projectIds);
    if (!r.ok) return notify({ kind: "error", text: r.message });
    const text = projectIds.length > 0 ? `Restored ${client.name} and its ${plural(projectIds.length)}.` : `Restored ${client.name}.`;
    notify({ kind: "info", text });
  }

  /** Archives the client with its active projects. Resolves to a refusal message, or null once it is done. */
  async function archive(client: ArchiveTarget): Promise<string | null> {
    const r = await archiveClientAction(client.id);
    if (!r.ok) return r.message;
    const n = r.projectIds.length;
    notify({
      kind: "info",
      text: n > 0 ? `Archived ${client.name} and ${plural(n)}.` : `Archived ${client.name}.`,
      undo: () => void undoArchive(client, r.projectIds),
    });
    return null;
  }

  async function archiveFromMenu(client: ArchiveTarget) {
    if (client.activeProjects > 0) return setConfirming(client);
    const refusal = await archive(client);
    if (refusal) notify({ kind: "error", text: refusal });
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

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Clients</h1>

      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row">
          <select
            aria-label="Filter clients by status"
            value={status}
            onChange={(e) => {
              clearTimeout(searchTimer.current);
              navigate({ status: e.target.value as ArchiveStatus, q: query });
            }}
            className="h-9 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {(Object.keys(STATUS_LABELS) as ArchiveStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <div className="relative sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search clients"
              placeholder="Search by name"
              value={query}
              onChange={(e) => onSearchChange(e.target.value)}
              className="h-9 bg-background pl-8"
            />
          </div>
        </div>
        {canManage && <AddClientForm />}
      </div>

      {!canManage && (
        <p className="text-sm text-muted-foreground">Only workspace owners and admins can add or change clients.</p>
      )}

      <div className="overflow-hidden rounded-lg border bg-background">
        <div className="border-b bg-muted/60 px-4 py-2 text-xs font-medium text-muted-foreground">Clients</div>
        {clients.length === 0 ? (
          <EmptyState status={status} search={search} canManage={canManage} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="px-4 text-xs uppercase tracking-wide">Name</TableHead>
                <TableHead className="w-28 px-4">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {clients.map((c) => (
                <ClientRow
                  key={c.id}
                  client={c}
                  canManage={canManage}
                  showArchivedTag={status === "all"}
                  onArchive={archiveFromMenu}
                  onRestore={restore}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      <ArchiveClientDialog client={confirming} onConfirm={archive} onClose={() => setConfirming(null)} />
      {toast && <ClientToast toast={toast} onDismiss={dismissToast} />}
    </div>
  );
}

function AddClientForm() {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Enter a client name");
      return;
    }
    startTransition(async () => {
      const r = await addClientAction(name);
      if (r.ok) {
        setName("");
        setError(null);
      } else setError(r.message);
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-1 md:w-96">
      <div className="flex gap-2">
        <Input
          aria-label="New client name"
          placeholder="Add new client"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "add-client-error" : undefined}
          className="h-9 bg-background"
        />
        <Button type="submit" className="h-9 px-5" disabled={pending}>
          Add
        </Button>
      </div>
      {error && (
        <p id="add-client-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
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
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(client.name);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<ActionResult>, onOk?: () => void) {
    startTransition(async () => {
      const r = await action();
      if (r.ok) {
        setError(null);
        onOk?.();
      } else setError(r.message);
    });
  }

  function saveRename() {
    if (draft.trim() === client.name) {
      setEditing(false);
      setError(null);
      return;
    }
    run(() => renameClientAction(client.id, draft), () => setEditing(false));
  }

  function cancelRename() {
    setDraft(client.name);
    setEditing(false);
    setError(null);
  }

  return (
    <TableRow data-testid="client-row" aria-busy={pending || undefined}>
      <TableCell className="px-4 py-2 align-middle">
        {editing ? (
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              saveRename();
            }}
          >
            <Input
              autoFocus
              aria-label="Client name"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") cancelRename();
              }}
              aria-invalid={error ? true : undefined}
              className="h-8 max-w-sm"
            />
            <Button type="submit" variant="ghost" size="icon" aria-label="Save name" disabled={pending}>
              <Check />
            </Button>
            <Button type="button" variant="ghost" size="icon" aria-label="Cancel rename" onClick={cancelRename}>
              <X />
            </Button>
          </form>
        ) : (
          <span className="font-medium">
            {client.name}
            {showArchivedTag && client.archived && (
              <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">Archived</span>
            )}
          </span>
        )}
        {error && (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {error}
          </p>
        )}
      </TableCell>
      <TableCell className="px-4 py-2 text-right align-middle">
        {canManage && (
          <div className="flex justify-end gap-1">
            {!editing && !client.archived && (
              <Button variant="ghost" size="icon" aria-label={`Rename ${client.name}`} onClick={() => setEditing(true)}>
                <Pencil />
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="ghost" size="icon" aria-label={`More actions for ${client.name}`} />}
              >
                <MoreVertical />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {client.archived ? (
                  <>
                    <DropdownMenuItem onClick={() => onRestore(client)}>Restore</DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => {
                        if (window.confirm(`Delete "${client.name}" permanently? This can't be undone.`)) {
                          run(() => deleteClientAction(client.id));
                        }
                      }}
                    >
                      Delete
                    </DropdownMenuItem>
                  </>
                ) : (
                  <DropdownMenuItem onClick={() => onArchive(client)}>Archive</DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </TableCell>
    </TableRow>
  );
}

function EmptyState({ status, search, canManage }: { status: ArchiveStatus; search: string; canManage: boolean }) {
  let title = "No clients yet";
  let hint = canManage
    ? "Add the people or companies you work for with the field above. Projects can then be grouped under them."
    : "An owner or admin of this workspace can add clients.";
  if (search.trim()) {
    title = `No clients match "${search.trim()}"`;
    hint = "Try a different name, or check the archived list.";
  } else if (status === "archived") {
    title = "No archived clients";
    hint = "Clients you archive show up here, and you can restore them at any time.";
  }
  return (
    <div className="flex flex-col items-center gap-1 px-6 py-14 text-center" data-testid="clients-empty">
      <p className="font-medium">{title}</p>
      <p className="max-w-md text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}
