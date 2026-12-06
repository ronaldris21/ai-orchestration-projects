"use server";

import { revalidatePath } from "next/cache";
import type { Failure, Result } from "@/server/catalog-common";
import { archiveClient, createClient, deleteClient, renameClient, restoreClient } from "@/server/clients";
import { getContext } from "@/server/context";

export type ActionResult = { ok: true } | Pick<Failure, "ok" | "error" | "message">;

// Server actions are public endpoints: the workspace and role come only from getContext(), and every argument is
// re-checked here because a caller can send anything.

async function done(result: Promise<Result<unknown>>): Promise<ActionResult> {
  const r = await result;
  if (!r.ok) return { ok: false, error: r.error, message: r.message };
  revalidatePath("/clients");
  return { ok: true };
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

export async function archiveClientAction(id: unknown): Promise<ActionResult> {
  return done(archiveClient(await getContext(), str(id)));
}

export async function restoreClientAction(id: unknown): Promise<ActionResult> {
  return done(restoreClient(await getContext(), str(id)));
}

export async function deleteClientAction(id: unknown): Promise<ActionResult> {
  return done(deleteClient(await getContext(), str(id)));
}
