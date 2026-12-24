"use client";

import { useEffect, useRef } from "react";
import { restoreProjectAction } from "@/app/(app)/projects/actions";
import type { EntryToast } from "@/components/tracker/entry-toasts";

type Row = { id: string; name: string };
type Push = (toast: Omit<EntryToast, "key">) => void;

/**
 * What happens after a row is archived or restored: a message (an archive can be undone from it), and, when the row
 * leaves the list, focus moves to a neighbour's menu instead of falling to the page.
 */
export function useArchiving(projects: readonly Row[], push: Push) {
  const leaving = useRef<{ id: string; next: string | undefined } | null>(null);

  useEffect(() => {
    const gone = leaving.current;
    if (!gone || projects.some((p) => p.id === gone.id)) return;
    leaving.current = null;
    // After the closing menu has tried to give focus back to the button that is now gone.
    requestAnimationFrame(() => {
      const next = gone.next && document.querySelector<HTMLElement>(`[data-item-id="${gone.next}"] button[aria-label^="More actions"]`);
      (next || document.querySelector<HTMLElement>('input[type="search"]'))?.focus();
    });
  }, [projects]);

  const leave = (id: string) => {
    const at = projects.findIndex((p) => p.id === id);
    leaving.current = { id, next: (projects[at + 1] ?? projects[at - 1])?.id };
  };

  return {
    archived(project: Row) {
      leave(project.id);
      const undo = async () => {
        const result = await restoreProjectAction(project.id);
        push(result.ok ? { kind: "info", text: `Restored ${project.name}.` } : { kind: "error", text: result.message });
      };
      push({ kind: "info", text: `Archived ${project.name}.`, undo: () => void undo() });
    },
    restored(project: Row) {
      leave(project.id);
      push({ kind: "info", text: `Restored ${project.name}.` });
    },
  };
}
