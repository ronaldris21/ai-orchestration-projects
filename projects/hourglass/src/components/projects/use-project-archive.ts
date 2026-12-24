"use client";

import { useEffect, useRef } from "react";
import { archiveProjectAction, restoreProjectAction } from "@/app/(app)/projects/actions";
import type { EntryToast } from "@/components/tracker/entry-toasts";
import { safely } from "@/components/catalog/safe-action";

type Project = { id: string; name: string };
type Notify = (toast: Omit<EntryToast, "key">) => void;

/**
 * Archive and restore, each saying what happened; an archive can be undone from its message. When the archived row
 * leaves the list, focus moves to the neighboring row's menu instead of being lost with it.
 */
export function useProjectArchive(projects: readonly Project[], notify: Notify) {
  const leaving = useRef<{ id: string; next: string | undefined } | null>(null);

  useEffect(() => {
    const gone = leaving.current;
    if (!gone || projects.some((p) => p.id === gone.id)) return;
    leaving.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const row = gone.next ? document.querySelector<HTMLElement>(`[data-item-id="${gone.next}"] [aria-label^="More actions"]`) : null;
    (row ?? document.querySelector<HTMLElement>('[aria-label="Search projects"]'))?.focus();
  }, [projects]);

  async function restore(project: Project) {
    const result = await safely(() => restoreProjectAction(project.id));
    if (result.ok) notify({ kind: "info", text: `Restored ${project.name}.` });
    return result;
  }

  async function archive(project: Project) {
    const at = projects.findIndex((p) => p.id === project.id);
    leaving.current = { id: project.id, next: (projects[at + 1] ?? projects[at - 1])?.id };
    const result = await safely(() => archiveProjectAction(project.id));
    if (!result.ok) {
      leaving.current = null;
      return result;
    }
    const undo = () =>
      void restore(project).then((r) => {
        if (!r.ok) notify({ kind: "error", text: r.message });
      });
    notify({ kind: "info", text: `Archived ${project.name}.`, undo });
    return result;
  }

  return { archive, restore };
}
