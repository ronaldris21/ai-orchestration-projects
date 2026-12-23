"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { ProjectChooser } from "@/components/tracker/project-picker";
import { buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NO_PROJECT, type SheetProject } from "@/lib/timesheet/sheet";
import { cn } from "@/lib/utils";

/** "Add row": picks a project, or none, to type time on. */
export function AddRow({ onAdd }: { onAdd: (project: SheetProject) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={cn(buttonVariants({ variant: "outline" }))}>
        <Plus />
        Add row
      </PopoverTrigger>
      <PopoverContent className="w-80" aria-label="Choose a project">
        <ProjectChooser
          onPick={(p) => {
            setOpen(false);
            onAdd(p ? { id: p.id, name: p.name, color: p.color, clientName: p.clientName } : NO_PROJECT);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
