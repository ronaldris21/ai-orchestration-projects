"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { startTransition, useState } from "react";
import { collapseName, nameKey } from "@/lib/names";

/** A row just added that sorts onto another page, or that the filters leave out. `note` it once it is saved. */
export function useAddedElsewhere(rows: readonly { name: string }[]) {
  const view = useSearchParams().toString();
  const [added, setAdded] = useState<{ name: string; view: string } | null>(null);
  // Once its row has been on the page, or the list has moved on, there is nothing left to tell: a later rename or
  // archive is not an addition elsewhere.
  const settled = added !== null && (added.view !== view || rows.some((r) => nameKey(r.name) === nameKey(added.name)));
  if (settled) setAdded(null);
  return {
    elsewhere: settled ? null : (added?.name ?? null),
    // In a transition, so it is told together with the rows that do or don't hold it.
    note: (name: string) => startTransition(() => setAdded({ name: collapseName(name), view })),
  };
}

/** The region is always there, so a screen reader hears what arrives in it; empty, it takes no room. */
export function AddedNotice({ name, show }: { name: string | null; show: (name: string) => void }) {
  const path = usePathname();
  return (
    <p role="status" className="text-sm empty:absolute">
      {name && (
        <>
          Added {name}.{" "}
          <Link
            href={`${path}?${new URLSearchParams({ q: name })}`}
            onNavigate={(event) => {
              event.preventDefault();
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
