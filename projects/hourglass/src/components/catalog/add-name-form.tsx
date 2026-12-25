"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FieldError, Input } from "@/components/ui/input";

type Props = {
  /** Singular, lower case: "client". */
  noun: string;
  add: (name: string) => Promise<{ ok: true } | { ok: false; message: string }>;
  inputRef?: React.Ref<HTMLInputElement>;
  maxLength?: number;
  onAdded: (name: string) => void;
};

/** The inline "Add new client" field and button above a catalog list. */
export function AddNameForm({ noun, add, inputRef, maxLength, onAdded }: Props) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const errorId = `add-${noun}-error`;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError(`Enter a ${noun} name`);
      return;
    }
    startTransition(async () => {
      const r = await add(name);
      if (r.ok) {
        setName("");
        setError(null);
        onAdded(name);
      } else setError(r.message);
    });
  }

  return (
    <form onSubmit={submit} aria-busy={pending || undefined} className="flex w-full flex-col gap-1 @[740px]:w-auto">
      <div className="flex gap-2">
        <Input
          ref={inputRef}
          aria-label={`New ${noun} name`}
          placeholder={`Add new ${noun}`}
          maxLength={maxLength}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="min-w-0 flex-1 @[740px]:w-64 @[740px]:flex-none"
        />
        <Button type="submit" pending={pending} className="px-5">
          Add
        </Button>
      </div>
      <FieldError id={errorId} message={error} />
    </form>
  );
}
