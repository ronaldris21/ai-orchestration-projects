"use client";

import { Plus } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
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
  onSaved: (name: string, created: boolean) => void;
};

/** Create / edit project dialog: name, client (with inline "+ Create client"), 12-color palette, billable by default. */
export function ProjectDialog({ open, onOpenChange, clients, project, onSaved }: Props) {
  const dirty = useRef(false);
  const [asking, setAsking] = useState(false);
  const close = () => {
    dirty.current = false;
    setAsking(false);
    onOpenChange(false);
  };
  // Escape, a click outside and the corner button ask before typed text is thrown away. Cancel says it outright.
  const change = (next: boolean) => {
    if (next) return onOpenChange(true);
    if (dirty.current) return setAsking(true);
    close();
  };
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
        {/* Remount the form for each opening so it starts from the project's current values. */}
        {open && (
          <ProjectForm
            key={project?.id ?? "new"}
            clients={clients}
            project={project}
            onDone={close}
            onSaved={onSaved}
            onDirty={(value) => {
              dirty.current = value;
            }}
            discard={asking ? { keep: () => setAsking(false), discard: close } : null}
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
  onSaved: Props["onSaved"];
  onDirty: (dirty: boolean) => void;
  /** Set while the person is being asked whether to throw their changes away. */
  discard: { keep: () => void; discard: () => void } | null;
};

const startValues = (project?: EditableProject): ProjectFormValues =>
  project ? { name: project.name, clientId: project.clientId ?? "", color: project.color, billableByDefault: project.billableByDefault } : emptyProjectForm();

const isChanged = (now: ProjectFormValues, then: ProjectFormValues, newClient: string) =>
  newClient.trim() !== "" || (Object.keys(then) as (keyof ProjectFormValues)[]).some((key) => now[key] !== then[key]);

/** Tells the dialog whether closing it would lose anything. */
function useReportDirty(changed: boolean, onDirty: (dirty: boolean) => void) {
  // A block body: an effect must return nothing or its cleanup.
  useEffect(() => {
    onDirty(changed);
  }, [changed, onDirty]);
}

function ProjectForm({ clients: initialClients, project, onDone, onSaved, onDirty, discard }: FormProps) {
  const [clients, setClients] = useState(initialClients);
  const [initial] = useState(() => startValues(project));
  const [values, setValues] = useState<ProjectFormValues>(initial);
  const [creatingClient, setCreatingClient] = useState(false);
  const [newClient, setNewClient] = useState("");
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, startTransition] = useTransition();
  useReportDirty(isChanged(values, initial, newClient), onDirty);

  // An edited project's client may be archived (not in the offered list); keep it selectable so saving doesn't drop it.
  const options = project?.clientId && !clients.some((c) => c.id === project.clientId) ? [...clients, { id: project.clientId, name: "(archived client)" }] : clients;

  function set<K extends keyof ProjectFormValues>(key: K, value: ProjectFormValues[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    setError(null);
  }

  function pickClient(value: string) {
    if (value === NEW_CLIENT) return setCreatingClient(true);
    setCreatingClient(false);
    set("clientId", value);
  }

  function changeNewClient(value: string) {
    setNewClient(value);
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
      if (!r.ok) return setError({ message: r.message });
      onSaved(check.value.name, !project);
      onDone();
    });
  }

  return (
    <form onSubmit={submit} aria-busy={pending || undefined} className="@container flex flex-col gap-4" noValidate>
      <DialogTitle>{project ? "Edit project" : "Create new project"}</DialogTitle>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="project-name">Project name</Label>
        <Input id="project-name" autoFocus placeholder="Enter project name" value={values.name} onChange={(e) => set("name", e.target.value)} {...problemOf(error, "name")} />
      </div>

      <ClientField
        value={creatingClient ? NEW_CLIENT : values.clientId}
        options={options}
        onPick={pickClient}
        {...problemOf(error, "client")}
      />

      {creatingClient && <NewClientPanel name={newClient} onChange={changeNewClient} onAdd={addClient} busy={pending} />}

      <ColorSwatches value={values.color} onChange={(c) => set("color", c)} {...problemOf(error, "color")} />

      <BillableField checked={values.billableByDefault} onChange={(on) => set("billableByDefault", on)} />

      <FormError message={error?.message} testId="project-form-error" id={ERROR_ID} />

      <FormFooter discard={discard} onCancel={onDone} submitLabel={project ? "Save" : "Create"} pending={pending} />
    </form>
  );
}

/** Cancel and submit, or, while the person is asked about their changes, keep and discard. */
function FormFooter({ discard, onCancel, submitLabel, pending }: { discard: FormProps["discard"]; onCancel: () => void; submitLabel: string; pending: boolean }) {
  if (discard) return <DiscardAsk {...discard} />;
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

function DiscardAsk({ keep, discard }: { keep: () => void; discard: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
      <p className="mr-auto text-sm font-medium">Discard what you changed?</p>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="ghost"
          autoFocus
          onClick={() => {
            keep();
            document.getElementById("project-name")?.focus();
          }}
        >
          Keep editing
        </Button>
        <Button type="button" variant="destructive" onClick={discard}>
          Discard
        </Button>
      </div>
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
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby="project-billable-help" className="size-4 accent-primary" />
        Billable by default
      </label>
      <p id="project-billable-help" className="text-xs text-muted-foreground">
        New time entries on this project start as billable.
      </p>
    </div>
  );
}
