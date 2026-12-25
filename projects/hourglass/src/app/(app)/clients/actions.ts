"use server";

import { revalidatePath } from "next/cache";
import type { Failure, Result } from "@/server/catalog-common";
import { archiveClient, createClient, deleteClient, renameClient, restoreClient, undoArchiveClient } from "@/server/clients";
import { getContext } from "@/server/context";

type Refusal = Pick<Failure, "ok" | "error" | "message">;
export type ActionResult = { ok: true } | Refusal;
export type ArchiveResult = { ok: true; stamp: string; projects: number } | (Refusal & { activeProjects?: number });
export type UndoResult = { ok: true; restored: number } | Refusal;
export type RestoreResult = { ok: true; archivedProjects: number } | Refusal;

// Server actions are public endpoints: the workspace and role come only from getContext(), and every argument is
// re-checked here because a caller can send anything.

async function done(result: Promise<Result<unknown>>): Promise<ActionResult> {
  const r = await result;
  if (!r.ok) return { ok: false, error: r.error, message: r.message };
  revalidateCatalog();
  return { ok: true };
}

function revalidateCatalog() {
  revalidatePath("/clients");
  revalidatePath("/projects");
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export async function addClientAction(name: unknown): Promise<ActionResult> {
  return done(createClient(await getContext(), { name: str(name) }));
}

export async function renameClientAction(id: unknown, name: unknown): Promise<ActionResult> {
  return done(renameClient(await getContext(), str(id), { name: str(name) }));
}

export async function archiveClientAction(id: unknown, expectedProjects?: unknown): Promise<ArchiveResult> {
  const r = await archiveClient(await getContext(), str(id), expectedProjects);
  // Also after a refusal: an out of date list is why the count or the archived state differed.
  revalidateCatalog();
  if (!r.ok) return { ok: false, error: r.error, message: r.message, activeProjects: r.activeProjects };
  return { ok: true, stamp: r.value.stamp, projects: r.value.projectIds.length };
}

export async function undoArchiveClientAction(id: unknown, claim: unknown): Promise<UndoResult> {
  const r = await undoArchiveClient(await getContext(), str(id), claim);
  // Also after a refusal: the list behind the message is out of date.
  revalidateCatalog();
  if (!r.ok) return { ok: false, error: r.error, message: r.message };
  return { ok: true, restored: r.value.restored };
}

export async function restoreClientAction(id: unknown, expectedWithIt?: unknown): Promise<RestoreResult> {
  const r = await restoreClient(await getContext(), str(id), expectedWithIt);
  // Also after a refusal: the list behind the message is out of date.
  revalidateCatalog();
  if (!r.ok) return { ok: false, error: r.error, message: r.message };
  return { ok: true, archivedProjects: r.value.archivedProjects };
}

export async function deleteClientAction(id: unknown): Promise<ActionResult> {
  return done(deleteClient(await getContext(), str(id)));
}
