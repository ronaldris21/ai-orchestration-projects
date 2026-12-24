"use client";

import { Plus } from "lucide-react";
import { useRef, useState } from "react";
import { ProjectChooser } from "@/components/tracker/project-picker";
import { buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NO_PROJECT, type SheetProject } from "@/lib/timesheet/sheet";
import { cn } from "@/lib/utils";

type Props = { onAdd: (project: SheetProject) => void; variant?: "default" | "outline" };

/** "Add row": picks a project, or none, to type time on. After a pick the focus is the grid's to place. */
export function AddRow({ onAdd, variant = "outline" }: Props) {
  const [open, setOpen] = useState(false);
  const picked = useRef(false);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        picked.current = false;
        setOpen(next);
      }}
    >
      <PopoverTrigger className={cn(buttonVariants({ variant }))}>
        <Plus />
        Add row
      </PopoverTrigger>
      <PopoverContent className="w-80" aria-label="Choose a project" finalFocus={() => !picked.current}>
        <ProjectChooser
          onPick={(p) => {
            picked.current = true;
            setOpen(false);
            onAdd(p ? { id: p.id, name: p.name, color: p.color, clientName: p.clientName } : NO_PROJECT);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
