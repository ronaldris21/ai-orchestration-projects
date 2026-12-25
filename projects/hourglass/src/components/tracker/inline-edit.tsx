"use client";

import { useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { isTouched } from "@/lib/edited-fields";
import { cn } from "@/lib/utils";
import { useRowHold } from "./row-hold";

type Props = {
  value: string;
  /** What the control does, for screen readers: "Edit description". */
  label: string;
  /** Saves `text` and returns null, or returns the message that says why it can't be saved (the editor stays open). */
  commit: (text: string) => string | null;
  /** Reports the message of a refused commit, and null once the editor closes or the text is accepted. */
  onError?: (message: string | null) => void;
  maxLength?: number;
  className?: string;
  inputClassName?: string;
  children: React.ReactNode;
};

/**
 * Text that turns into an input when clicked. Enter or leaving the field saves a changed text, Esc drops it. A field left
 * with the text it opened with saves nothing, also when `value` is newer by then. A refused commit keeps the field open
 * with its text, so nothing the user typed is lost.
 */
export function InlineEdit({ value, label, commit, onError, maxLength, className, inputClassName, children }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  // What the editor opened with. `value` can move on under an open editor, and only the user's own change is a save.
  const opened = useRef(value);
  const settled = useRef(false);
  useRowHold(draft !== null);

  const close = () => {
    settled.current = true;
    setDraft(null);
    onError?.(null);
  };
  const save = () => {
    if (draft === null || settled.current) return;
    if (!isTouched(draft, opened.current)) return close();
    const error = commit(draft);
    if (error) onError?.(error);
    else close();
  };

  if (draft === null) {
    return (
      <button
        type="button"
        title={label}
        onClick={() => {
          settled.current = false;
          opened.current = value;
          setDraft(value);
        }}
        className={cn("min-w-0 rounded-md px-1 py-0.5 outline-none transition-colors duration-(--duration-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background", className)}
      >
        {children}
      </button>
    );
  }

  return (
    <Input
      autoFocus
      aria-label={label}
      autoComplete="off"
      maxLength={maxLength}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          save();
        } else if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
      className={cn("h-8 px-2", inputClassName)}
    />
  );
}
