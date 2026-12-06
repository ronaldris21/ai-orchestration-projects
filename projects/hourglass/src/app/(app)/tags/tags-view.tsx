"use client";

import { Menu } from "@base-ui/react/menu";
import { cn } from "cn";
import { Check, MoreVertical, Pencil, Search, Tag as TagIcon, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { TagStatus } from "@/server/tags";
import { addTagAction, archiveTagAction, renameTagAction, restoreTagAction, type TagActionResult } from "./actions";

export type TagRowData = { id: string; name: string; archived: boolean };

type Props = { tags: TagRowData[]; status: TagStatus; search: string; canManage: boolean };

const STATUS_LABELS: Record<TagStatus, string> = {
  active: "Show active",
  archived: "Show archived",
  all: "Show all",
};

const NAME_MAX = 100;

const field =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20";

/** Tags page: status filter, search, inline add, rename in place, archive/restore. Members can add but not change. */
export function TagsView({ tags, status, search, canManage }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [query, setQuery] = useState(search);

  function navigate(next: { status?: TagStatus; q?: string }) {
    const sp = new URLSearchParams(params.toString());
    const nextStatus = next.status ?? status;
    const nextQ = next.q ?? query;
    if (nextStatus === "active") sp.delete("status");
    else sp.set("status", nextStatus);
    if (nextQ.trim()) sp.set("q", nextQ.trim());
    else sp.delete("q");
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  // Debounced search: the URL (and so the server-rendered list) follows 250 ms after typing stops.
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(searchTimer.current), []);
  function onSearchChange(value: string) {
    setQuery(value);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => navigate({ q: value }), 250);
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Tags</h1>

      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row">
          <select
            aria-label="Filter tags by status"
            value={status}
            onChange={(e) => navigate({ status: e.target.value as TagStatus })}
            className={cn(field, "w-auto pr-2")}
          >
            {(Object.keys(STATUS_LABELS) as TagStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <div className="relative sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              aria-label="Search tags"
              placeholder="Search by name"
              value={query}
              onChange={(e) => onSearchChange(e.target.value)}
              className={cn(field, "pl-8")}
            />
          </div>
        </div>
        <AddTagForm />
      </div>

      <div className="overflow-hidden rounded-lg border bg-background">
        <div className="border-b bg-muted/60 px-4 py-2 text-xs font-medium text-muted-foreground">Tags</div>
        {tags.length === 0 ? (
          <EmptyState status={status} search={search} />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                <th scope="col" className="h-10 px-4 text-left text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Name
                </th>
                <th scope="col" className="w-28 px-4">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tags.map((t) => (
                <TagRow key={t.id} tag={t} canManage={canManage} showArchivedBadge={status === "all"} />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function AddTagForm() {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Enter a tag name");
      return;
    }
    startTransition(async () => {
      const r = await addTagAction(name);
      if (r.ok) {
        setName("");
        setError(null);
      } else setError(r.message);
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-1 md:w-96">
      <div className="flex gap-2">
        <input
          aria-label="New tag name"
          placeholder="Add new tag"
          maxLength={NAME_MAX}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "add-tag-error" : undefined}
          className={field}
        />
        <Button type="submit" className="h-9 px-5" disabled={pending}>
          Add
        </Button>
      </div>
      {error && (
        <p id="add-tag-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

function TagRow({ tag, canManage, showArchivedBadge }: { tag: TagRowData; canManage: boolean; showArchivedBadge: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(tag.name);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<TagActionResult>, onOk?: () => void) {
    startTransition(async () => {
      const r = await action();
      if (r.ok) {
        setError(null);
        onOk?.();
      } else setError(r.message);
    });
  }

  function saveRename() {
    if (draft.trim() === tag.name) {
      setEditing(false);
      setError(null);
      return;
    }
    run(() => renameTagAction(tag.id, draft), () => setEditing(false));
  }

  function cancelRename() {
    setDraft(tag.name);
    setEditing(false);
    setError(null);
  }

  return (
    <tr data-testid="tag-row" aria-busy={pending || undefined} className="border-b last:border-0 hover:bg-muted/40">
      <td className="px-4 py-3 align-top">
        {editing ? (
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              saveRename();
            }}
          >
            <input
              autoFocus
              aria-label="Tag name"
              maxLength={NAME_MAX}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") cancelRename();
              }}
              aria-invalid={error ? true : undefined}
              className={cn(field, "h-8 max-w-sm")}
            />
            <Button type="submit" variant="ghost" size="icon" aria-label="Save name" disabled={pending}>
              <Check />
            </Button>
            <Button type="button" variant="ghost" size="icon" aria-label="Cancel rename" onClick={cancelRename}>
              <X />
            </Button>
          </form>
        ) : (
          <span className="inline-flex min-h-8 items-center font-medium">
            {tag.name}
            {showArchivedBadge && tag.archived && (
              <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">Archived</span>
            )}
          </span>
        )}
        {error && (
          <p role="alert" className="mt-1 text-sm text-destructive">
            {error}
          </p>
        )}
      </td>
      <td className="px-4 py-3 text-right align-top">
        {canManage && (
          <div className="flex justify-end gap-1">
            {!editing && !tag.archived && (
              <Button variant="ghost" size="icon" aria-label={`Rename ${tag.name}`} onClick={() => setEditing(true)}>
                <Pencil />
              </Button>
            )}
            <Menu.Root>
              <Menu.Trigger render={<Button variant="ghost" size="icon" aria-label={`More actions for ${tag.name}`} />}>
                <MoreVertical />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner className="isolate z-50 outline-none" align="end" sideOffset={4}>
                  <Menu.Popup className="min-w-32 rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none">
                    <Menu.Item
                      className="flex cursor-default items-center rounded-md px-2 py-1.5 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                      onClick={() => run(() => (tag.archived ? restoreTagAction(tag.id) : archiveTagAction(tag.id)))}
                    >
                      {tag.archived ? "Restore" : "Archive"}
                    </Menu.Item>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          </div>
        )}
      </td>
    </tr>
  );
}

function EmptyState({ status, search }: { status: TagStatus; search: string }) {
  let title = "No tags yet";
  let hint = "Tags label work that cuts across projects, like meetings or bug fixes. Add your first one above.";
  if (search.trim()) {
    title = `No tags match "${search.trim()}"`;
    hint = "Try another name, or switch the filter to see archived tags.";
  } else if (status === "archived") {
    title = "No archived tags";
    hint = "Tags you archive show up here, and you can restore them at any time.";
  }
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-20 text-center" data-testid="tags-empty">
      <div className="mb-1 flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <TagIcon className="size-6" />
      </div>
      <p className="font-medium">{title}</p>
      <p className="max-w-md text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}
