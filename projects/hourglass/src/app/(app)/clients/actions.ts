"use server";

import { revalidatePath } from "next/cache";
import type { Failure, Result } from "@/server/catalog-common";
import { archiveClient, createClient, deleteClient, renameClient, restoreClient, undoArchiveClient } from "@/server/clients";
import { getContext } from "@/server/context";

type Refusal = Pick<Failure, "ok" | "error" | "message">;
export type ActionResult = { ok: true } | Refusal;
export type ArchiveResult = { ok: true; projectIds: string[] } | Refusal;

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

export async function archiveClientAction(id: unknown): Promise<ArchiveResult> {
  const r = await archiveClient(await getContext(), str(id));
  if (!r.ok) return { ok: false, error: r.error, message: r.message };
  revalidateCatalog();
  return { ok: true, projectIds: r.value.projectIds };
}

export async function undoArchiveClientAction(id: unknown, projectIds: unknown): Promise<ActionResult> {
  return done(undoArchiveClient(await getContext(), str(id), projectIds));
}

export async function restoreClientAction(id: unknown): Promise<ActionResult> {
  return done(restoreClient(await getContext(), str(id)));
}

export async function deleteClientAction(id: unknown): Promise<ActionResult> {
  return done(deleteClient(await getContext(), str(id)));
}
