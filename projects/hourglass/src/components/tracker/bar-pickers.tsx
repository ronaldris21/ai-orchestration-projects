import { ProjectPicker } from "./project-picker";
import type { ProjectOption, ProjectRef, TagRef } from "./picker-types";
import { TagPicker } from "./tag-picker";

type Props = {
  project: ProjectRef | null;
  tags: readonly TagRef[];
  onProject: (project: ProjectOption | null) => void;
  onTags: (tags: TagRef[]) => void;
};

/** The project and tag buttons of the timer bar, in timer and manual mode. */
export function BarPickers({ project, tags, onProject, onTags }: Props) {
  return (
    <div data-slot="timer-pickers" className="flex min-w-0 items-center gap-1">
      <ProjectPicker value={project} onChange={onProject} />
      <TagPicker value={tags} onChange={onTags} />
    </div>
  );
}
