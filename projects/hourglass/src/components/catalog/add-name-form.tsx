"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FieldError, Input } from "@/components/ui/input";
import { attempt } from "@/lib/action-failure";

type Result = { ok: true } | { ok: false; message: string };

type Props = {
  /** Singular, lower case: "client". */
  noun: string;
  add: (name: string) => Promise<Result>;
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

  /** Reads what was sent: a press before the scripts load holds what was typed, which the state never saw. */
  function submit(form: FormData) {
    const sent = String(form.get("name"));
    if (!sent.trim()) {
      setError(`Enter a ${noun} name`);
      return;
    }
    startTransition(async () => {
      const words = { tried: `add ${sent.trim()}`, done: `${sent.trim()} was added` };
      const r = await attempt<Result>(() => add(sent), words, (message) => ({ ok: false, message }));
      if (r.ok) {
        setName("");
        setError(null);
        onAdded(sent);
      } else {
        setName((now) => now || sent); // What was typed since the press stays.
        setError(r.message);
      }
    });
  }

  // A client function, so that React keeps an early press and sends it once loaded. Not reset: the typed name stays.
  return (
    <form action={submit} onReset={(e) => e.preventDefault()} aria-busy={pending || undefined} className="flex w-full flex-col gap-1 @[740px]:w-auto">
      <div className="flex gap-2">
        <Input
          ref={inputRef}
          name="name"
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
