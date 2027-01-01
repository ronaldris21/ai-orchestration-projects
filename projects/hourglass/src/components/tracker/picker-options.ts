import { billableWithProject } from "@/lib/billable";
import type { ProjectOption, ProjectRef, TagChange, TagOption, TagRef } from "./picker-types";

export type { ProjectOption, TagOption };

export const NO_CLIENT = "No client";

export type ProjectGroup = { key: string; label: string; projects: ProjectOption[] };

export type ProjectItem = { kind: "none" } | { kind: "project"; project: ProjectOption } | { kind: "create"; name: string };

const fold = (s: string) => s.trim().toLocaleLowerCase();
const byName = (a: string, b: string) => fold(a).localeCompare(fold(b)) || a.localeCompare(b);

function matchesProject(p: ProjectOption, q: string): boolean {
  if (!q) return true;
  return fold(p.name).includes(q) || fold(p.clientName ?? NO_CLIENT).includes(q);
}

/** Projects that match the search by project or client name, grouped by client (A to Z), "No client" last. */
export function groupProjects(projects: readonly ProjectOption[], query: string): ProjectGroup[] {
  const q = fold(query);
  const groups = new Map<string, ProjectGroup>();
  for (const p of projects) {
    if (!matchesProject(p, q)) continue;
    const key = p.clientName === null ? "" : fold(p.clientName);
    const group = groups.get(key) ?? { key: key || "none", label: p.clientName ?? NO_CLIENT, projects: [] };
    group.projects.push(p);
    groups.set(key, group);
  }
  const sorted = [...groups.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : byName(a, b)));
  return sorted.map(([, g]) => ({ ...g, projects: g.projects.sort((a, b) => byName(a.name, b.name)) }));
}

/** The typed name when it can become a new item: not empty and not already taken (case-insensitive), else null. */
export function createCandidate(query: string, existing: readonly { name: string }[]): string | null {
  const name = query.trim();
  if (!name) return null;
  return existing.some((e) => fold(e.name) === fold(name)) ? null : name;
}

/** Everything the project picker lists, in keyboard order: No project (only before a search), the projects, then Create. */
export function projectItems(projects: readonly ProjectOption[], query: string, opts: { canCreate: boolean }): ProjectItem[] {
  const items: ProjectItem[] = fold(query) ? [] : [{ kind: "none" }];
  for (const group of groupProjects(projects, query)) for (const project of group.projects) items.push({ kind: "project", project });
  const name = opts.canCreate ? createCandidate(query, projects) : null;
  if (name) items.push({ kind: "create", name });
  return items;
}

export function filterTags(tags: readonly TagOption[], query: string): TagOption[] {
  const q = fold(query);
  return tags.filter((t) => !q || fold(t.name).includes(q)).sort((a, b) => byName(a.name, b.name));
}

export type PickState = { project: ProjectRef | null; tags: TagRef[]; billable: boolean };
export type PickChange = { project?: ProjectOption | null; tags?: TagRef[] };
export type PickPatch = { projectId?: string | null; tags?: TagChange };

const toRef = (p: ProjectOption): ProjectRef => ({ id: p.id, name: p.name, color: p.color, clientName: p.clientName });

function withProject(cur: PickState, project: ProjectOption | null, touched: boolean): { state: PickState; patch: PickPatch } | null {
  const projectId = project?.id ?? null;
  if (projectId === (cur.project?.id ?? null)) return null;
  const billable = touched ? cur.billable : billableWithProject(cur.billable, cur.project ? null : project);
  return { state: { ...cur, project: project && toRef(project), billable }, patch: { projectId } };
}

/** What turns the tags `from` into `to`. */
export function tagChange(from: readonly TagRef[], to: readonly TagRef[]): TagChange {
  const had = new Set(from.map((t) => t.id));
  const has = new Set(to.map((t) => t.id));
  return { add: [...has].filter((id) => !had.has(id)), remove: [...had].filter((id) => !has.has(id)) };
}

/** The tags part of a patch: nothing when the pick changes no tag. */
function tagPatch(cur: PickState, tags: TagRef[] | undefined): PickPatch {
  const change = tags && tagChange(cur.tags, tags);
  return change && (change.add.length || change.remove.length) ? { tags: change } : {};
}

/**
 * What an entry (or the timer's draft) becomes when the user picks a project and/or tags, and the patch that saves it.
 * `$` shows what the server will save (billableWithProject) and is never in the patch: only a click on `$` sends it.
 * `touched` is for a draft, which isn't saved yet: the user's click then holds over the pick. Null when nothing changes.
 */
export function applyPick(cur: PickState, change: PickChange, touched: boolean): { state: PickState; patch: PickPatch } | null {
  const project = change.project === undefined ? null : withProject(cur, change.project, touched);
  const state: PickState = { ...(project?.state ?? cur), ...(change.tags ? { tags: change.tags } : {}) };
  const patch: PickPatch = { ...project?.patch, ...tagPatch(cur, change.tags) };
  return Object.keys(patch).length === 0 ? null : { state, patch };
}
