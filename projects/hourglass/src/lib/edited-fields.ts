import { useState } from "react";

/**
 * The rule of an editor that saves on Save or on leaving (CLK-398, CLK-418): a field shows the newest saved text until
 * it is typed in, then what was typed, and only a field the person changed is theirs to save.
 */

/** True when `text` is a change the person asked for: it differs from what the field showed when they began typing. */
export const isTouched = (text: string, shownThen: string): boolean => text !== shownThen;

type Typed = { text: string; over: string };

/**
 * The fields of such an editor over `saved`, the newest saved texts. `shown` goes into the inputs; `values` is what Save
 * works with: the newest texts, with the fields the person changed on top.
 */
export function useEditedFields<F extends Record<keyof F, string>>(saved: F) {
  const [typed, setTyped] = useState<Partial<Record<keyof F, Typed>>>({});
  const shown = { ...saved };
  const values = { ...saved };
  for (const key in typed) {
    const { text, over } = typed[key]!;
    shown[key] = text as F[typeof key];
    if (isTouched(text, over)) values[key] = text as F[typeof key];
  }
  return {
    shown,
    values,
    type: (key: keyof F, text: string) => setTyped((now) => ({ ...now, [key]: { text, over: now[key]?.over ?? saved[key] } })),
    /** A field left as it was shown is nobody's: it follows the newest saved text again. */
    leave: (key: keyof F) =>
      setTyped((now) => {
        const field = now[key];
        if (!field || isTouched(field.text, field.over)) return now;
        const rest = { ...now };
        delete rest[key];
        return rest;
      }),
  };
}
