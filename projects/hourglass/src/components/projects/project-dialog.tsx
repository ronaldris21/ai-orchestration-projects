"use client";

import { Plus } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { createClientInlineAction, createProjectAction, updateProjectAction } from "@/app/(app)/projects/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FormError, Input, Label, NativeSelect } from "@/components/ui/input";
import { ColorSwatches } from "./color-swatches";
import { emptyProjectForm, validateProjectForm, type ProjectFormValues } from "./project-form";

export type ClientOption = { id: string; name: string };
export type EditableProject = { id: string; name: string; clientId: string | null; color: string; billableByDefault: boolean };

const NEW_CLIENT = "__new__";
const ERROR_ID = "project-form-error";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clients: ClientOption[];
  /** Present when editing; absent when creating. */
  project?: EditableProject;
  /** Where focus goes when the dialog closes: what opened it may be gone by then (a menu item). */
  returnFocus?: React.RefObject<HTMLElement | null>;
  onSaved?: (name: string, created: boolean) => void;
};

/** Create / edit project dialog: name, client (with inline "+ Create client"), 12-color palette, billable by default. */
export function ProjectDialog({ open, onOpenChange, clients, project, returnFocus, onSaved }: Props) {
  // Whether the form holds something typed or changed, and whether we are asking before throwing it away.
  const dirty = useRef(false);
  const [asking, setAsking] = useState(false);

  function close() {
    dirty.current = false;
    setAsking(false);
    onOpenChange(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (next) return onOpenChange(true);
        // Escape, a click outside and the close button never drop a draft without asking.
        if (dirty.current) {
          details.cancel();
          return setAsking(true);
        }
        close();
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto" finalFocus={returnFocus}>
        {/* Remount the form for each opening so it starts from the project's current values. */}
        {open && (
          <ProjectForm
            key={project?.id ?? "new"}
            clients={clients}
            project={project}
            onDone={close}
            onSaved={onSaved}
            onDirty={(value) => (dirty.current = value)}
            asking={asking}
            onKeepEditing={() => setAsking(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type FormProps = {
  clients: ClientOption[];
  project?: EditableProject;
  onDone: () => void;
  onSaved?: (name: string, created: boolean) => void;
  onDirty: (dirty: boolean) => void;
  asking: boolean;
  onKeepEditing: () => void;
};

/** Creating a client without leaving the form: whether its panel is open, the name typed in it, and the list with it added. */
function useNewClient(offered: ClientOption[]) {
  const [clients, setClients] = useState(offered);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  async function add() {
    const r = await createClientInlineAction(name);
    if (r.ok) {
      setClients((cs) => [...cs, r.value].sort((a, b) => a.name.localeCompare(b.name)));
      setCreating(false);
      setName("");
    }
    return r;
  }
  return { clients, creating, setCreating, name, setName, add };
}

function ProjectForm({ clients: initialClients, project, onDone, onSaved, onDirty, asking, onKeepEditing }: FormProps) {
  const client = useNewClient(initialClients);
  const [initial] = useState<ProjectFormValues>(() => initialValues(project));
  const [values, setValues] = useState(initial);
  const nameRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function markDirty(next: ProjectFormValues, typedClient: string) {
    onDirty(typedClient.trim() !== "" || (Object.keys(initial) as (keyof ProjectFormValues)[]).some((key) => next[key] !== initial[key]));
  }

  const options = withOwnClient(client.clients, project);

  function set<K extends keyof ProjectFormValues>(key: K, value: ProjectFormValues[K]) {
    const next = { ...values, [key]: value };
    setValues(next);
    markDirty(next, client.name);
    setError(null);
  }

  function pickClient(value: string) {
    if (value === NEW_CLIENT) return client.setCreating(true);
    client.setCreating(false);
    set("clientId", value);
  }

  function changeNewClient(value: string) {
    client.setName(value);
    markDirty(values, value);
    setError(null);
  }

  function addClient() {
    startTransition(async () => {
      const r = await client.add();
      if (!r.ok) return setError({ field: "client", message: r.message });
      setValues((v) => ({ ...v, clientId: r.value.id }));
      onDirty(true);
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
      if (r.ok) {
        onSaved?.(check.value.name, !project);
        onDone();
      } else setError({ message: r.message });
    });
  }

  return (
    <form onSubmit={submit} aria-busy={pending || undefined} className="@container flex flex-col gap-4" noValidate>
      <DialogTitle>{project ? "Edit project" : "Create new project"}</DialogTitle>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="project-name">Project name</Label>
        <Input ref={nameRef} id="project-name" autoFocus placeholder="Enter project name" value={values.name} onChange={(e) => set("name", e.target.value)} {...problemOf(error, "name")} />
      </div>

      <ClientField value={client.creating ? NEW_CLIENT : values.clientId} options={options} onPick={pickClient} {...problemOf(error, "client")} />

      {client.creating && <NewClientPanel name={client.name} onChange={changeNewClient} onAdd={addClient} busy={pending} />}

      <ColorSwatches value={values.color} onChange={(c) => set("color", c)} {...problemOf(error, "color")} />

      <BillableField checked={values.billableByDefault} onChange={(on) => set("billableByDefault", on)} />

      <FormError message={error?.message} testId="project-form-error" id={ERROR_ID} />

      <Footer
        asking={asking}
        pending={pending}
        submitLabel={project ? "Save" : "Create"}
        onCancel={onDone}
        onKeep={() => {
          onKeepEditing();
          nameRef.current?.focus();
        }}
      />
    </form>
  );
}

const initialValues = (project?: EditableProject): ProjectFormValues =>
  project ? { name: project.name, clientId: project.clientId ?? "", color: project.color, billableByDefault: project.billableByDefault } : emptyProjectForm();

/** An edited project's client may be archived (not in the offered list): it stays selectable, so saving doesn't drop it. */
const withOwnClient = (clients: ClientOption[], project?: EditableProject): ClientOption[] =>
  project?.clientId && !clients.some((c) => c.id === project.clientId) ? [...clients, { id: project.clientId, name: "(archived client)" }] : clients;

type FooterProps = { asking: boolean; pending: boolean; submitLabel: string; onCancel: () => void; onKeep: () => void };

/** Cancel and submit, or the question a dismissal with a draft asks. Cancel is also what "Discard" does. */
function Footer({ asking, pending, submitLabel, onCancel, onKeep }: FooterProps) {
  if (asking) return <DiscardQuestion onKeep={onKeep} onDiscard={onCancel} />;
  return (
    <div className="flex justify-end gap-2 border-t pt-4">
      <Button type="button" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" pending={pending}>
        {submitLabel}
      </Button>
    </div>
  );
}

/** Asked in place of the footer when the dialog is dismissed with a draft in it. Focus starts on the safe answer. */
function DiscardQuestion({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  return (
    <div role="alertdialog" aria-label="Discard your changes?" className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
      <p className="mr-auto text-sm font-medium">Discard your changes?</p>
      <Button type="button" variant="ghost" autoFocus onClick={onKeep}>
        Keep editing
      </Button>
      <Button type="button" variant="destructive" onClick={onDiscard}>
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
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby="project-billable-help" className="size-6 shrink-0 accent-primary" />
        Billable by default
      </label>
      <p id="project-billable-help" className="text-xs text-muted-foreground">
        New time entries on this project start as billable.
      </p>
    </div>
  );
}
