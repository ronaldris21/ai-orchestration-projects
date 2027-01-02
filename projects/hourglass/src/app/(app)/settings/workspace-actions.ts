"use server";

import { getContext } from "@/server/context";
import { deleteCurrentWorkspace, type DeleteWorkspaceResult } from "@/server/workspace-deletion";

/** The page leaves with a full load after this, so nothing is revalidated. */
export async function deleteWorkspaceAction(input: unknown): Promise<DeleteWorkspaceResult> {
  const ctx = await getContext();
  return deleteCurrentWorkspace(ctx, input);
}
