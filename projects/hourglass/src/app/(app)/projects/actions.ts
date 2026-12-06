"use server";

import { revalidatePath } from "next/cache";
import type { Failure, Result } from "@/server/catalog-common";
import { createClient } from "@/server/clients";
import { getContext } from "@/server/context";
import { archiveProject, createProject, restoreProject, updateProject, type ProjectInput } from "@/server/projects";

export type ActionResult<T = undefined> = { ok: true; value: T } | Pick<Failure, "ok" | "error" | "message">;

// Server actions are public endpoints: workspace and role come only from getContext(), and src/server/projects.ts
// re-validates every field and refuses writes from members.

function toInput(raw: unknown): ProjectInput {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { name: o.name, clientId: o.clientId, color: o.color, billableByDefault: o.billableByDefault };
}

async function finish<T, U>(result: Promise<Result<T>>, pick: (v: T) => U): Promise<ActionResult<U>> {
  const r = await result;
  if (!r.ok) return { ok: false, error: r.error, message: r.message };
  revalidatePath("/projects");
  return { ok: true, value: pick(r.value) };
}

export async function createProjectAction(input: unknown) {
  return finish(createProject(await getContext(), toInput(input)), (p) => ({ id: p.id }));
}

export async function updateProjectAction(id: unknown, input: unknown) {
  return finish(updateProject(await getContext(), typeof id === "string" ? id : "", toInput(input)), (p) => ({ id: p.id }));
}

export async function archiveProjectAction(id: unknown) {
  return finish(archiveProject(await getContext(), typeof id === "string" ? id : ""), () => undefined);
}

export async function restoreProjectAction(id: unknown) {
  return finish(restoreProject(await getContext(), typeof id === "string" ? id : ""), () => undefined);
}

/** "+ Create client" inside the project dialog: returns the new client so the dialog can select it. */
export async function createClientInlineAction(name: unknown) {
  return finish(createClient(await getContext(), { name: typeof name === "string" ? name : "" }), (c) => ({ id: c.id, name: c.name }));
}
