"use client";

import { useEffect, useRef } from "react";
import { archiveProjectAction, restoreProjectAction } from "@/app/(app)/projects/actions";
import { useEntryToasts } from "@/components/tracker/entry-toasts";
import { actionFailure, failureText } from "@/lib/action-failure";
import type { ProjectRowData } from "./projects-table";
import type { ProjectFilter } from "./projects-toolbar";

/** A row that has to leave the list, or come back to it, before focus goes to `focus`'s menu (else the fallback). */
type Move = { gone?: string; shown?: string; focus?: string };
/** `from` is where focus was at the press. */
type Wanted = Move & { from: Element | null };

const menuOf = (id: string) => document.querySelector<HTMLElement>(`[data-item-id="${id}"] button[aria-label^="More actions"]`);

function hasShown({ gone, shown }: Move, projects: ProjectRowData[]): boolean {
  const listed = (id: string) => projects.some((p) => p.id === id);
  return !(gone && listed(gone)) && !(shown && !listed(shown));
}

/** Whether the person has put focus somewhere else since the press. */
const movedOn = (from: Element | null) => ![null, document.body, from].includes(document.activeElement);

/**
 * Where focus goes once a row has left or come back. A move happens only if the person has not moved focus themselves:
 * it is on nothing (its element went with the change) or still where it was at the press.
 */
function useFocusAfter(projects: ProjectRowData[], fallback: React.RefObject<HTMLElement | null>, { status, search, client }: ProjectFilter) {
  const wanted = useRef<Wanted | null>(null);
  // Another filter or search lists other rows, so a request from before it would act long after its press. This effect
  // is declared first, to run before the move below.
  useEffect(() => void (wanted.current = null), [status, search, client]);

  useEffect(() => {
    const next = wanted.current;
    if (!next || !hasShown(next, projects)) return;
    wanted.current = null;
    if (movedOn(next.from)) return;
    ((next.focus && menuOf(next.focus)) || fallback.current)?.focus();
  }, [projects, fallback]);

  /** Call at the press. The answer takes the request back, unless a later press has asked since. */
  return function ask(move: Move) {
    const mine: Wanted = { ...move, from: document.activeElement };
    wanted.current = mine;
    return () => {
      if (wanted.current === mine) wanted.current = null;
    };
  };
}

/**
 * Archive and restore with what they leave behind: a message saying what happened (with Undo for an archive) and focus
 * on something that is still on the screen once the row has left or come back.
 */
export function useProjectChanges(projects: ProjectRowData[], fallback: React.RefObject<HTMLElement | null>, filter: ProjectFilter) {
  const { status } = filter;
  const { toasts, push, dismiss } = useEntryToasts();
  const ask = useFocusAfter(projects, fallback, filter);
  // Undo is pressed later than the render that offered it, so it reads the filter from here.
  const view = useRef(status);
  useEffect(() => void (view.current = status), [status]);

  const neighbor = (id: string) => {
    const at = projects.findIndex((p) => p.id === id);
    return (projects[at + 1] ?? projects[at - 1])?.id;
  };

  /** An archive or a restore. Under All the row stays listed, so there is nothing to move to (CLK-242 B02). */
  function leave(project: ProjectRowData, action: typeof archiveProjectAction) {
    const drop = status === "all" ? undefined : ask({ gone: project.id, focus: neighbor(project.id) });
    return action(project.id).then(
      (r) => {
        if (!r.ok) drop?.();
        return r;
      },
      (e: unknown) => {
        drop?.();
        throw e;
      },
    );
  }

  async function undo(project: ProjectRowData) {
    // The pressed Undo goes with its message. In the Archived view the row it restores then leaves the list.
    const drop = ask(view.current === "archived" ? { gone: project.id } : { shown: project.id, focus: project.id });
    const r = await restoreProjectAction(project.id).catch(actionFailure);
    if (typeof r === "string") {
      drop();
      const text = failureText(r, { tried: `undo archiving ${project.name}`, done: `archiving ${project.name} was undone` });
      // Restoring twice does no harm, so the press is offered again. A page from before a deploy can never send it.
      return push({ kind: "error", text, undo: r === "outdated" ? undefined : () => void undo(project) });
    }
    if (!r.ok) drop();
    push(r.ok ? { kind: "info", text: `Restored ${project.name}.` } : { kind: "error", text: `${project.name} is still archived. ${r.message}` });
  }

  return {
    toasts,
    dismiss,
    say: (text: string) => push({ kind: "info", text }),
    archive: (project: ProjectRowData) => leave(project, archiveProjectAction),
    archived: (project: ProjectRowData) => push({ kind: "info", text: `Archived ${project.name}.`, undo: () => void undo(project) }),
    restore: (project: ProjectRowData) => leave(project, restoreProjectAction),
    restored: (project: ProjectRowData) => push({ kind: "info", text: `Restored ${project.name}.` }),
  };
}
