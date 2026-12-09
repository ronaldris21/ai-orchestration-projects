import "server-only";
// What the project and tag pickers offer (owner: CLK-14): the caller's active projects with their client, and the
// active tags. Archived ones are left out, so a picker can never newly set one (the entry write refuses it as well).
import type { ProjectOption, TagOption } from "@/components/tracker/picker-types";
import { canManageCatalog, type WorkspaceContext } from "./catalog-common";
import { listProjects } from "./projects";
import { listTags } from "./tags";

export type PickerCatalogData = { projects: ProjectOption[]; tags: TagOption[]; canCreateProject: boolean };

export async function loadPickerCatalog(ctx: WorkspaceContext): Promise<PickerCatalogData> {
  const [projects, tags] = await Promise.all([listProjects(ctx), listTags(ctx)]);
  return {
    projects: projects.map((p) => ({ id: p.id, name: p.name, color: p.color, clientId: p.clientId, clientName: p.clientName, billableByDefault: p.billableByDefault })),
    tags: tags.map((t) => ({ id: t.id, name: t.name })),
    canCreateProject: canManageCatalog(ctx.role),
  };
}
