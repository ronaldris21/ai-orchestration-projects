"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";
import { collapseName, nameKey } from "@/lib/names";
import { focusRow, movedOn } from "./use-list-focus";

/** "Show it" goes away when it is followed: focus goes on to the row it shows, once that is listed. */
function useSeekRow(rows: readonly { id: string; name: string }[]) {
  const sought = useRef<{ name: string; from: Element | null } | null>(null);
  useEffect(() => {
    const wanted = sought.current;
    const row = wanted && rows.find((r) => nameKey(r.name) === nameKey(wanted.name));
    if (!row) return;
    sought.current = null;
    if (!movedOn(wanted.from)) focusRow(row.id);
  }, [rows]);
  /** Call at the press. */
  return (name: string) => {
    sought.current = { name, from: document.activeElement };
  };
}

/** A row just added that sorts onto another page, or that the filters leave out. `note` it once it is saved. */
export function useAddedElsewhere(rows: readonly { id: string; name: string }[]) {
  const seek = useSeekRow(rows);
  const view = useSearchParams().toString();
  const [added, setAdded] = useState<{ name: string; view: string } | null>(null);
  // Once its row has been on the page, or the list has moved on, there is nothing left to tell: a later rename or
  // archive is not an addition elsewhere.
  const settled = added !== null && (added.view !== view || rows.some((r) => nameKey(r.name) === nameKey(added.name)));
  if (settled) setAdded(null);
  return {
    seek,
    elsewhere: settled ? null : (added?.name ?? null),
    // In a transition, so it is told together with the rows that do or don't hold it.
    note: (name: string) => startTransition(() => setAdded({ name: collapseName(name), view })),
  };
}

/** The region is always there, so a screen reader hears what arrives in it; empty, it takes no room. */
export function AddedNotice({ added, show }: { added: Pick<ReturnType<typeof useAddedElsewhere>, "elsewhere" | "seek">; show: (name: string) => void }) {
  const path = usePathname();
  const name = added.elsewhere;
  return (
    <p role="status" className="text-sm empty:absolute">
      {name && (
        <>
          Added {name}.{" "}
          <Link
            href={`${path}?${new URLSearchParams({ q: name })}`}
            onNavigate={(event) => {
              event.preventDefault();
              added.seek(name);
              show(name);
            }}
            className="font-medium text-primary underline underline-offset-4"
          >
            Show it
          </Link>
        </>
      )}
    </p>
  );
}
