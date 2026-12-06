"use client";

import { Check, Plus } from "lucide-react";
import { useState, useTransition } from "react";
import { createClientInlineAction, createProjectAction, updateProjectAction } from "@/app/(app)/projects/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { PROJECT_COLORS } from "@/lib/project-colors";
import { cn } from "@/lib/utils";
import { COLOR_NAMES, emptyProjectForm, validateProjectForm, type ProjectFormValues } from "./project-form";

export type ClientOption = { id: string; name: string };
export type EditableProject = { id: string; name: string; clientId: string | null; color: string; billableByDefault: boolean };

const NEW_CLIENT = "__new__";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clients: ClientOption[];
  /** Present when editing; absent when creating. */
  project?: EditableProject;
};

/** Create / edit project dialog: name, client (with inline "+ Create client"), 12-color palette, billable by default. */
export function ProjectDialog({ open, onOpenChange, clients, project }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* Remount the form for each opening so it starts from the project's current values. */}
        {open && <ProjectForm key={project?.id ?? "new"} clients={clients} project={project} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ProjectForm({ clients: initialClients, project, onDone }: { clients: ClientOption[]; project?: EditableProject; onDone: () => void }) {
  const [clients, setClients] = useState(initialClients);
  const [values, setValues] = useState<ProjectFormValues>(() =>
    project ? { name: project.name, clientId: project.clientId ?? "", color: project.color, billableByDefault: project.billableByDefault } : emptyProjectForm(),
  );
  const [creatingClient, setCreatingClient] = useState(false);
  const [newClient, setNewClient] = useState("");
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  // An edited project's client may be archived (not in the offered list); keep it selectable so saving doesn't drop it.
  const options = project?.clientId && !clients.some((c) => c.id === project.clientId) ? [...clients, { id: project.clientId, name: "(archived client)" }] : clients;

  function set<K extends keyof ProjectFormValues>(key: K, value: ProjectFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    setError(null);
  }

  function addClient() {
    startTransition(async () => {
      const r = await createClientInlineAction(newClient);
      if (!r.ok) {
        setError({ field: "client", message: r.message });
        return;
      }
      setClients((cs) => [...cs, r.value].sort((a, b) => a.name.localeCompare(b.name)));
      set("clientId", r.value.id);
      setCreatingClient(false);
      setNewClient("");
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const check = validateProjectForm(values, options.map((c) => c.id));
    if (!check.ok) {
      setError({ field: check.field, message: check.message });
      return;
    }
    startTransition(async () => {
      const r = project ? await updateProjectAction(project.id, check.value) : await createProjectAction(check.value);
      if (r.ok) onDone();
      else setError({ message: r.message });
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <DialogTitle>{project ? "Edit project" : "Create new project"}</DialogTitle>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="project-name">Project name</Label>
          <Input
            id="project-name"
            autoFocus
            placeholder="Enter project name"
            value={values.name}
            onChange={(e) => set("name", e.target.value)}
            aria-invalid={error?.field === "name" || undefined}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="project-client">Client</Label>
          <select
            id="project-client"
            value={creatingClient ? NEW_CLIENT : values.clientId}
            onChange={(e) => {
              if (e.target.value === NEW_CLIENT) setCreatingClient(true);
              else {
                setCreatingClient(false);
                set("clientId", e.target.value);
              }
            }}
            aria-invalid={error?.field === "client" || undefined}
            className="h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="">No client</option>
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value={NEW_CLIENT}>+ Create client</option>
          </select>
        </div>
      </div>

      {creatingClient && (
        <div className="flex items-end gap-2 rounded-lg bg-muted/60 p-3">
          <div className="flex flex-1 flex-col gap-1.5">
            <Label htmlFor="new-client-name">New client name</Label>
            <Input
              id="new-client-name"
              value={newClient}
              onChange={(e) => {
                setNewClient(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addClient();
                }
              }}
            />
          </div>
          <Button type="button" variant="outline" className="h-9" disabled={pending || !newClient.trim()} onClick={addClient}>
            <Plus /> Add client
          </Button>
        </div>
      )}

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Color</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Color">
          {PROJECT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={values.color === c}
              aria-label={COLOR_NAMES[c]}
              onClick={() => set("color", c)}
              className={cn(
                "flex size-7 items-center justify-center rounded-full ring-offset-2 ring-offset-popover outline-none focus-visible:ring-2 focus-visible:ring-ring",
                values.color === c && "ring-2 ring-foreground",
              )}
              style={{ backgroundColor: c }}
            >
              {values.color === c && <Check className="size-4 text-white" aria-hidden />}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={values.billableByDefault}
          onChange={(e) => set("billableByDefault", e.target.checked)}
          className="size-4 accent-primary"
        />
        Billable by default
      </label>

      {error && (
        <p role="alert" data-testid="project-form-error" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error.message}
        </p>
      )}

      <div className="flex justify-end gap-2 border-t pt-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {project ? "Save" : "Create"}
        </Button>
      </div>
    </form>
  );
}
