"use client";

import { useEffect, useRef } from "react";
import { archiveProjectAction, restoreProjectAction } from "@/app/(app)/projects/actions";
import { useEntryToasts } from "@/components/tracker/entry-toasts";
import { actionFailure, failureText } from "@/lib/action-failure";
import type { ProjectRowData } from "./projects-table";

type Wanted = { gone?: string; shown?: string; focus?: string };

const menuOf = (id: string) => document.querySelector<HTMLElement>(`[data-item-id="${id}"] button[aria-label^="More actions"]`);

/**
 * Archive and restore with what they leave behind: a message saying what happened (with Undo for an archive) and focus
 * on something that is still on the screen once the row has left or come back.
 */
export function useProjectChanges(projects: ProjectRowData[], fallback: React.RefObject<HTMLElement | null>) {
  const { toasts, push, dismiss } = useEntryToasts();
  const wanted = useRef<Wanted | null>(null);

  useEffect(() => {
    const next = wanted.current;
    if (!next) return;
    const listed = (id: string) => projects.some((p) => p.id === id);
    if ((next.gone && listed(next.gone)) || (next.shown && !listed(next.shown))) return;
    wanted.current = null;
    ((next.focus && menuOf(next.focus)) || fallback.current)?.focus();
  }, [projects, fallback]);

  const neighbor = (id: string) => {
    const at = projects.findIndex((p) => p.id === id);
    return (projects[at + 1] ?? projects[at - 1])?.id;
  };

  async function undo(project: ProjectRowData) {
    wanted.current = { shown: project.id, focus: project.id };
    const r = await restoreProjectAction(project.id).catch(actionFailure);
    if (typeof r === "string") {
      return push({ kind: "error", text: failureText(r, { tried: `undo archiving ${project.name}`, done: `archiving ${project.name} was undone` }) });
    }
    push(r.ok ? { kind: "info", text: `Restored ${project.name}.` } : { kind: "error", text: `${project.name} is still archived. ${r.message}` });
  }

  return {
    toasts,
    dismiss,
    say: (text: string) => push({ kind: "info", text }),
    archive(project: ProjectRowData) {
      wanted.current = { gone: project.id, focus: neighbor(project.id) };
      return archiveProjectAction(project.id);
    },
    archived: (project: ProjectRowData) => push({ kind: "info", text: `Archived ${project.name}.`, undo: () => void undo(project) }),
    restore(project: ProjectRowData) {
      wanted.current = { gone: project.id, focus: neighbor(project.id) };
      return restoreProjectAction(project.id);
    },
    restored: (project: ProjectRowData) => push({ kind: "info", text: `Restored ${project.name}.` }),
  };
}
