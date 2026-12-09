"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { createPickerProjectAction, createPickerTagAction, type CreateResult } from "@/app/(app)/tracker/picker-actions";
import type { ProjectOption, TagOption } from "./picker-types";

type Create<T> = (name: string) => Promise<CreateResult<T>>;

export type PickerCatalog = {
  projects: readonly ProjectOption[];
  tags: readonly TagOption[];
  canCreateProject: boolean;
  createProject: Create<ProjectOption>;
  createTag: Create<TagOption>;
};

const NOT_AVAILABLE = async (): Promise<CreateResult<never>> => ({ ok: false, error: "Creating isn't available here." });

const EMPTY: PickerCatalog = { projects: [], tags: [], canCreateProject: false, createProject: NOT_AVAILABLE, createTag: NOT_AVAILABLE };

const Context = createContext<PickerCatalog>(EMPTY);

export const usePickerCatalog = () => useContext(Context);

type Props = { projects: ProjectOption[]; tags: TagOption[]; canCreateProject: boolean; children: React.ReactNode };

/**
 * The projects and tags every picker on the page offers, loaded once by the server page. A project or tag created from
 * one picker is added here, so the other pickers list it at once without another request.
 */
export function PickerCatalogProvider({ projects: initialProjects, tags: initialTags, canCreateProject, children }: Props) {
  const [projects, setProjects] = useState(initialProjects);
  const [tags, setTags] = useState(initialTags);

  const createProject = useCallback<Create<ProjectOption>>(async (name) => {
    const r = await safely(() => createPickerProjectAction(name));
    if (r.ok) setProjects((prev) => [...prev, r.value]);
    return r;
  }, []);
  const createTag = useCallback<Create<TagOption>>(async (name) => {
    const r = await safely(() => createPickerTagAction(name));
    if (r.ok) setTags((prev) => [...prev, r.value]);
    return r;
  }, []);

  const value = useMemo(() => ({ projects, tags, canCreateProject, createProject, createTag }), [projects, tags, canCreateProject, createProject, createTag]);
  return <Context value={value}>{children}</Context>;
}

async function safely<T>(run: () => Promise<CreateResult<T>>): Promise<CreateResult<T>> {
  try {
    return (await run()) ?? { ok: false, error: "Couldn't reach the server. Try again." };
  } catch {
    return { ok: false, error: "Couldn't reach the server. Try again." };
  }
}
