"use server";

import { revalidatePath } from "next/cache";
import { getContext } from "@/server/context";
import { archiveTag, createTag, renameTag, restoreTag, type TagFailure, type TagResult } from "@/server/tags";

export type TagActionResult = { ok: true } | TagFailure;

// Server actions are public endpoints: the workspace and role come only from getContext(), and the server module
// re-checks every argument because a caller can send anything.

async function done(result: Promise<TagResult<unknown>>): Promise<TagActionResult> {
  const r = await result;
  if (!r.ok) return { ok: false, error: r.error, message: r.message };
  revalidatePath("/tags");
  return { ok: true };
}

export async function addTagAction(name: unknown): Promise<TagActionResult> {
  return done(createTag(await getContext(), { name }));
}

export async function renameTagAction(id: unknown, name: unknown): Promise<TagActionResult> {
  return done(renameTag(await getContext(), id, { name }));
}

export async function archiveTagAction(id: unknown): Promise<TagActionResult> {
  return done(archiveTag(await getContext(), id));
}

export async function restoreTagAction(id: unknown): Promise<TagActionResult> {
  return done(restoreTag(await getContext(), id));
}
