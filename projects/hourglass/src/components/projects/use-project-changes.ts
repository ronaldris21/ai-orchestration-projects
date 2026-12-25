"use client";

import { useEffect, useRef } from "react";
import { archiveProjectAction, restoreProjectAction } from "@/app/(app)/projects/actions";
import { useListFocus } from "@/components/catalog/use-list-focus";
import { useEntryToasts } from "@/components/tracker/entry-toasts";
import { actionFailure, failureText } from "@/lib/action-failure";
import type { ProjectRowData } from "./projects-table";
import type { ProjectFilter } from "./projects-toolbar";

/**
 * Archive and restore with what they leave behind: a message saying what happened (with Undo for an archive) and focus
 * on something that is still on the screen once the row has left or come back.
 */
export function useProjectChanges(projects: ProjectRowData[], fallback: React.RefObject<HTMLElement | null>, { status, search, client }: ProjectFilter) {
  const { toasts, push, dismiss } = useEntryToasts();
  const focus = useListFocus(projects, `${status}|${search}|${client}`, fallback);
  // Undo is pressed later than the render that offered it, so it reads the filter from here.
  const view = useRef(status);
  useEffect(() => void (view.current = status), [status]);

  /** An archive or a restore. Under All the row stays listed, so there is nothing to move to (CLK-242 B02). */
  const leave = (project: ProjectRowData, action: typeof archiveProjectAction) => focus.leave(project.id, () => action(project.id), status === "all");

  async function undo(project: ProjectRowData) {
    // The pressed Undo goes with its message. In the Archived view the row it restores then leaves the list.
    const request = view.current === "archived" ? focus.leaving(project.id) : focus.returning(project.id);
    const r = await restoreProjectAction(project.id).catch(actionFailure);
    if (typeof r === "string") {
      request.cancel();
      const text = failureText(r, { tried: `undo archiving ${project.name}`, done: `archiving ${project.name} was undone` });
      // Restoring twice does no harm, so the press is offered again. A page from before a deploy can never send it.
      return push({ kind: "error", text, undo: r === "outdated" ? undefined : () => void undo(project) });
    }
    if (r.ok) request.answered();
    else request.cancel();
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
