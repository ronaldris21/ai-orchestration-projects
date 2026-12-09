"use server";

import type { ProjectOption, TagOption } from "@/components/tracker/picker-types";
import { getContext } from "@/server/context";
import { createProject } from "@/server/projects";
import { createTag } from "@/server/tags";

export type CreateResult<T> = { ok: true; value: T } | { ok: false; error: string };

const NETWORK_ERROR = "Couldn't create it. Try again.";

// Server actions are public endpoints: the workspace and role come only from getContext(), and the server modules
// re-check the role (projects: owners and admins; tags: any member) and every argument.

/** Creates a project with no client, from the name typed in the project picker. */
export async function createPickerProjectAction(name: unknown): Promise<CreateResult<ProjectOption>> {
  const r = await createProject(await getContext(), { name });
  if (!r.ok) return { ok: false, error: r.message || NETWORK_ERROR };
  const p = r.value;
  return { ok: true, value: { id: p.id, name: p.name, color: p.color, clientId: null, clientName: null, billableByDefault: p.billableByDefault } };
}

/** Creates a tag from the name typed in the tag picker. */
export async function createPickerTagAction(name: unknown): Promise<CreateResult<TagOption>> {
  const r = await createTag(await getContext(), { name });
  if (!r.ok) return { ok: false, error: r.message || NETWORK_ERROR };
  return { ok: true, value: { id: r.value.id, name: r.value.name } };
}
