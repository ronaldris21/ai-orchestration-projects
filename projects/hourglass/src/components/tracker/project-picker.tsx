"use client";

import { Check, FolderPlus } from "lucide-react";
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { usePickerCatalog } from "./picker-catalog";
import { groupProjects, projectItems, type ProjectItem } from "./picker-options";
import { PickerPanel, usePickerSearch, type PanelRow } from "./picker-panel";
import { pickerTrigger } from "./picker-trigger";
import type { ProjectOption, ProjectRef } from "./picker-types";
import { ProjectDot } from "./project-dot";

type Props = {
  value: ProjectRef | null;
  /** The project chosen, or null for "No project". The picker closes as soon as it is called. */
  onChange: (project: ProjectOption | null) => void;
  /** `bar` is the compact button of the timer bar; `row` is the inline label of an entry row. */
  variant?: "bar" | "row";
  disabled?: boolean;
};

/** A popover with a search box that picks one project, grouped by client. Keyboard: type, arrows, Enter. */
export function ProjectPicker({ value, onChange, variant = "bar", disabled }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        data-testid="project-picker"
        aria-label={value ? `Project: ${value.name}${value.clientName ? `, ${value.clientName}` : ""}. Change` : "Project: none. Choose"}
        title={value ? (variant === "row" ? projectTitle(value) : undefined) : "Choose a project"}
        className={pickerTrigger(variant, !value, "max-w-56")}
      >
        {value ? <ProjectLabel project={value} variant={variant} /> : <><FolderPlus className="size-4 shrink-0" aria-hidden /><span className={variant === "row" ? "sr-only" : undefined}>Project</span></>}
      </PopoverTrigger>
      <PopoverContent className="w-80" aria-label="Choose a project">
        <ProjectChooser
          value={value}
          onPick={(p) => {
            setOpen(false);
            onChange(p);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

const projectTitle = (project: ProjectRef) => (project.clientName ? `${project.name} · ${project.clientName}` : project.name);

/** The dot, the name and "· Client" of a project. In a row the client gives way first: only a name longer than the slot is cut. */
export function ProjectLabel({ project, variant = "bar" }: { project: ProjectRef; variant?: "bar" | "row" }) {
  const nameFirst = variant === "row";
  return (
    <>
      <ProjectDot color={project.color} />
      <span data-testid="project-name" className={nameFirst ? "max-w-full shrink-0 truncate font-medium" : "truncate font-medium"}>{project.name}</span>
      {project.clientName && <span data-testid="project-client" className="min-w-0 truncate text-muted-foreground">· {project.clientName}</span>}
    </>
  );
}

/** The search box and project list, for a popover with its own trigger. `value` undefined: nothing is marked as chosen. */
export function ProjectChooser({ value, onPick }: { value?: ProjectRef | null; onPick: (project: ProjectOption | null) => void }) {
  const catalog = usePickerCatalog();
  const search = usePickerSearch(catalog.createProject, onPick);

  const items = projectItems(catalog.projects, search.query, { canCreate: catalog.canCreateProject });
  const headings = headingByProject(catalog.projects, search.query);
  const rows = items.map((item) => toRow(item, { value, headings, onPick, create: (name) => void search.create(name) }));
  return (
    <PickerPanel
      label="Search projects"
      placeholder="Search by project or client"
      query={search.query}
      onQuery={search.setQuery}
      rows={rows}
      empty="No projects match."
      error={search.error}
    />
  );
}

/** The client heading to draw above each project: only the first project of a group gets one. */
function headingByProject(projects: readonly ProjectOption[], query: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const group of groupProjects(projects, query)) if (group.projects[0]) map.set(group.projects[0].id, group.label);
  return map;
}

type RowContext = { value: ProjectRef | null | undefined; headings: Map<string, string>; onPick: (p: ProjectOption | null) => void; create: (name: string) => void };

function toRow(item: ProjectItem, { value, headings, onPick, create }: RowContext): PanelRow {
  if (item.kind === "none") {
    return { key: "none", selected: value === null, onSelect: () => onPick(null), content: <><span className="flex-1">No project</span>{value === null && <Check className="size-4" aria-hidden />}</> };
  }
  if (item.kind === "create") {
    return { key: "create", onSelect: () => create(item.name), content: <span className="truncate font-medium text-primary">+ Create project &ldquo;{item.name}&rdquo;</span> };
  }
  const p = item.project;
  return {
    key: p.id,
    heading: headings.get(p.id),
    selected: value?.id === p.id,
    onSelect: () => onPick(p),
    content: (
      <>
        <ProjectDot color={p.color} />
        <span className="flex-1 truncate">{p.name}</span>
        {value?.id === p.id && <Check className="size-4" aria-hidden />}
      </>
    ),
  };
}
