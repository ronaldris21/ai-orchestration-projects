"use client";

import type { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { createClientInlineAction, createProjectAction, updateProjectAction } from "@/app/(app)/projects/actions";
import type { ActionWords } from "@/components/catalog/use-catalog-row";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FormError, Input, Label, NativeSelect } from "@/components/ui/input";
import { actionFailure, failureText } from "@/lib/action-failure";
import { ColorSwatches } from "./color-swatches";
import { emptyProjectForm, validateProjectForm, type ProjectFormValues } from "./project-form";

export type ClientOption = { id: string; name: string };
export type EditableProject = { id: string; name: string; clientId: string | null; color: string; billableByDefault: boolean };

const NEW_CLIENT = "__new__";
const ERROR_ID = "project-form-error";

type Props = {
  open: boolean;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
  /** Told what was done, for the message on the page. */
  onSaved: (message: string) => void;
  clients: ClientOption[];
  /** Present when editing; absent when creating. */
  project?: EditableProject;
};

/** Escape, a click outside and the X ask before typed text is thrown away. Cancel says so itself. */
function useDraftGuard(open: boolean, onClose: () => void) {
  const dirtyRef = useRef(false);
  const [asking, setAsking] = useState(false);
  // A new opening never starts with the question still up.
  if (!open && asking) setAsking(false);

  function onOpenChange(next: boolean, details: DialogPrimitive.Root.ChangeEventDetails) {
    if (next) return;
    if (!dirtyRef.current) return onClose();
    details.cancel();
    setAsking((up) => !up);
  }

  return { dirtyRef, asking, keep: () => setAsking(false), onOpenChange };
}

/** Create / edit project dialog: name, client (with inline "+ Create client"), 12-color palette, billable by default. */
export function ProjectDialog({ open, onClose, returnFocus, onSaved, clients, project }: Props) {
  const guard = useDraftGuard(open, onClose);
  return (
    <Dialog open={open} onOpenChange={guard.onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto" finalFocus={returnFocus}>
        {/* Remount the form for each opening so it starts from the project's current values. */}
        {open && <ProjectForm key={project?.id ?? "new"} clients={clients} project={project} guard={guard} onDone={onClose} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  );
}

type FormProps = { clients: ClientOption[]; project?: EditableProject; guard: ReturnType<typeof useDraftGuard>; onDone: () => void; onSaved: (message: string) => void };

/** The action's own answer, or the sentence about a request that got none, so the form keeps what was typed. */
function answer<T extends { ok: boolean }>(request: Promise<T>, words: ActionWords) {
  return request.catch(async (e: unknown) => ({ ok: false as const, message: failureText(await actionFailure(e), words) }));
}

const startValues = (project?: EditableProject): ProjectFormValues =>
  project ? { name: project.name, clientId: project.clientId ?? "", color: project.color, billableByDefault: project.billableByDefault } : emptyProjectForm();

type Problem = { field?: string; message: string } | null;

/** The inline "+ Create client": its name, and adding it to the offered list. */
function useNewClient(initial: ClientOption[], { onAdded, onProblem }: { onAdded: (id: string) => void; onProblem: (problem: Problem) => void }) {
  const [clients, setClients] = useState(initial);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [pending, startTransition] = useTransition();

  function add() {
    startTransition(async () => {
      const typed = name.trim();
      const r = await answer(createClientInlineAction(name), { tried: `add ${typed}`, done: `${typed} was added` });
      if (!r.ok) return onProblem({ field: "client", message: r.message });
      setClients((cs) => [...cs, r.value].sort((a, b) => a.name.localeCompare(b.name)));
      onAdded(r.value.id);
      setOpen(false);
      setName("");
    });
  }

  return {
    clients,
    open,
    setOpen,
    name,
    pending,
    add,
    change(value: string) {
      setName(value);
      onProblem(null);
    },
  };
}

/** The form's values and its saving. A refusal or a failed request leaves everything typed in place. */
function useProjectForm({ clients: initialClients, project, guard, onDone, onSaved }: FormProps) {
  const [values, setValues] = useState(() => startValues(project));
  const [error, setError] = useState<Problem>(null);
  const [saving, startTransition] = useTransition();

  function set<K extends keyof ProjectFormValues>(key: K, value: ProjectFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    setError(null);
  }

  const newClient = useNewClient(initialClients, { onAdded: (id) => set("clientId", id), onProblem: setError });
  const { clients } = newClient;
  // An edited project's client may be archived (not in the offered list); keep it selectable so saving doesn't drop it.
  const options = project?.clientId && !clients.some((c) => c.id === project.clientId) ? [...clients, { id: project.clientId, name: "(archived client)" }] : clients;

  const typed = values.name !== (project?.name ?? "") || newClient.name.trim() !== "";
  const { dirtyRef } = guard;
  useEffect(() => {
    dirtyRef.current = typed;
    return () => void (dirtyRef.current = false);
  }, [dirtyRef, typed]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const check = validateProjectForm(values, options.map((c) => c.id));
    if (!check.ok) return setError({ field: check.field, message: check.message });
    const { name } = check.value;
    const words = project ? { tried: `save ${name}`, done: `${name} was saved` } : { tried: `create ${name}`, done: `${name} was created` };
    startTransition(async () => {
      const r = await answer(project ? updateProjectAction(project.id, check.value) : createProjectAction(check.value), words);
      if (!r.ok) return setError({ message: r.message });
      onDone();
      onSaved(`${project ? "Saved" : "Created"} ${check.value.name}.`);
    });
  }

  function pickClient(value: string) {
    newClient.setOpen(value === NEW_CLIENT);
    if (value !== NEW_CLIENT) set("clientId", value);
  }

  return { values, set, error, options, newClient, pickClient, submit, pending: saving || newClient.pending };
}

function ProjectForm(props: FormProps) {
  const { project, guard, onDone } = props;
  const { values, set, error, options, newClient, pickClient, submit, pending } = useProjectForm(props);
  const nameRef = useRef<HTMLInputElement>(null);

  return (
    <form onSubmit={submit} aria-busy={pending || undefined} className="@container flex flex-col gap-4" noValidate>
      <DialogTitle>{project ? "Edit project" : "Create new project"}</DialogTitle>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="project-name">Project name</Label>
        <Input ref={nameRef} id="project-name" autoFocus placeholder="Enter project name" value={values.name} onChange={(e) => set("name", e.target.value)} {...problemOf(error, "name")} />
      </div>

      <ClientField value={newClient.open ? NEW_CLIENT : values.clientId} options={options} onPick={pickClient} {...problemOf(error, "client")} />

      {newClient.open && <NewClientPanel name={newClient.name} onChange={newClient.change} onAdd={newClient.add} busy={pending} />}

      <ColorSwatches value={values.color} onChange={(c) => set("color", c)} {...problemOf(error, "color")} />

      <BillableField checked={values.billableByDefault} onChange={(on) => set("billableByDefault", on)} />

      <FormError message={error?.message} testId="project-form-error" id={ERROR_ID} />

      {guard.asking ? (
        <DiscardQuestion
          onKeep={() => {
            guard.keep();
            nameRef.current?.focus();
          }}
          onDiscard={onDone}
        />
      ) : (
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" pending={pending}>
            {project ? "Save" : "Create"}
          </Button>
        </div>
      )}
    </form>
  );
}

function DiscardQuestion({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  return (
    <div role="group" aria-labelledby="project-discard" className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
      <p id="project-discard" role="alert" className="mr-auto font-medium">
        Discard what you typed?
      </p>
      <Button type="button" variant="outline" autoFocus onClick={onKeep}>
        Keep editing
      </Button>
      <Button type="button" variant="destructive-solid" onClick={onDiscard}>
        Discard
      </Button>
    </div>
  );
}

type FormProblem = { field?: string; message: string } | null;

/** The aria attributes that tie a field to the form's error message when that error is about the field. */
function problemOf(error: FormProblem, field: string) {
  const about = error?.field === field;
  return { "aria-invalid": about || undefined, "aria-describedby": about ? ERROR_ID : undefined };
}

type ClientFieldProps = { value: string; options: ClientOption[]; onPick: (value: string) => void; "aria-invalid"?: boolean; "aria-describedby"?: string };

function ClientField({ value, options, onPick, ...aria }: ClientFieldProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="project-client">Client</Label>
      <NativeSelect id="project-client" value={value} onChange={(e) => onPick(e.target.value)} className="w-full" {...aria}>
        <option value="">No client</option>
        {options.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        <option value={NEW_CLIENT}>+ Create client</option>
      </NativeSelect>
    </div>
  );
}

function NewClientPanel({ name, onChange, onAdd, busy }: { name: string; onChange: (value: string) => void; onAdd: () => void; busy: boolean }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-muted/50 p-3 @[440px]:flex-row @[440px]:items-end">
      <div className="flex flex-1 flex-col gap-1.5">
        <Label htmlFor="new-client-name">New client name</Label>
        <Input
          id="new-client-name"
          value={name}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onAdd();
            }
          }}
        />
      </div>
      <Button type="button" variant="outline" disabled={busy || !name.trim()} onClick={onAdd}>
        <Plus /> Add client
      </Button>
    </div>
  );
}

function BillableField({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="flex h-9 items-center gap-2 text-sm">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby="project-billable-help" className="size-6 accent-primary" />
        Billable by default
      </label>
      <p id="project-billable-help" className="text-xs text-muted-foreground">
        New time entries on this project start as billable.
      </p>
    </div>
  );
}
