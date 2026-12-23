"use client";

import { Check } from "lucide-react";
import { useRef } from "react";
import { PROJECT_COLOR_INK, PROJECT_COLORS, type ProjectColor } from "@/lib/project-colors";
import { cn } from "@/lib/utils";
import { COLOR_NAMES } from "./project-form";

type Props = { value: string; onChange: (color: ProjectColor) => void; "aria-invalid"?: boolean; "aria-describedby"?: string };

/** Where focus and selection go for a key pressed on swatch `index`, or null for a key the group ignores. Arrows wrap around. */
function swatchAfterKey(key: string, index: number, count: number): number | null {
  if (key === "ArrowRight" || key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowLeft" || key === "ArrowUp") return (index + count - 1) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** The 12 project colors as one radio group: Tab enters on the selected swatch, arrows move and select, Home and End jump. */
export function ColorSwatches({ value, onChange, "aria-invalid": invalid, "aria-describedby": describedBy }: Props) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const selected = PROJECT_COLORS.findIndex((c) => c === value);

  function onKeyDown(e: React.KeyboardEvent, index: number) {
    const target = swatchAfterKey(e.key, index, PROJECT_COLORS.length);
    if (target === null) return;
    e.preventDefault();
    onChange(PROJECT_COLORS[target]!);
    refs.current[target]?.focus();
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2">
        <span id="project-color-label" className="text-sm font-medium">
          Color
        </span>
        <span className="text-xs text-muted-foreground">{COLOR_NAMES[value as ProjectColor] ?? ""}</span>
      </div>
      <div
        role="radiogroup"
        aria-labelledby="project-color-label"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className="grid grid-cols-6 justify-items-center gap-3 @[440px]:grid-cols-12 @[440px]:gap-2"
      >
        {PROJECT_COLORS.map((c, i) => {
          const on = c === value;
          return (
            <button
              key={c}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={COLOR_NAMES[c]}
              title={COLOR_NAMES[c]}
              tabIndex={on || (selected === -1 && i === 0) ? 0 : -1}
              onClick={() => onChange(c)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={cn(
                "flex size-7 items-center justify-center rounded-full outline-none ring-offset-2 ring-offset-popover focus-visible:ring-2 focus-visible:ring-ring",
                on && "ring-2 ring-foreground",
              )}
              style={{ backgroundColor: c }}
            >
              {on && <Check className="size-4" style={{ color: PROJECT_COLOR_INK[c] }} aria-hidden />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
