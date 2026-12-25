"use client";

import { Search, X } from "lucide-react";
import { useImperativeHandle, useRef, type Ref } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Props = {
  /** Names the box for a screen reader. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
  placeholder?: string;
  maxLength?: number;
  inputRef?: Ref<HTMLInputElement>;
  onEnter?: () => void;
  /** Focus has left the field, the clear button included. */
  onBlur?: () => void;
  className?: string;
};

/** The one search box of a list: an icon, the text, and a button that empties it. */
export function SearchField({ label, value, onChange, onClear, placeholder = "Search by name", maxLength, inputRef, onEnter, onBlur, className }: Props) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(inputRef, () => input.current!, []);
  return (
    <div
      className={cn("relative", className)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onBlur?.();
      }}
    >
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        ref={input}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        maxLength={maxLength}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) onEnter?.();
        }}
        // The browser's own clear button would sit beside ours, which takes room only when there is text to clear.
        className={cn("pl-9 [&::-webkit-search-cancel-button]:appearance-none", value === "" ? "pr-2" : "pr-9")}
      />
      {value !== "" && (
        <button
          type="button"
          aria-label="Clear search"
          className="absolute top-0 right-0 flex size-9 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          // Keeps the focus in the box while the mouse is down, so pressing this is not leaving the field.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            onClear();
            input.current?.focus();
          }}
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}
