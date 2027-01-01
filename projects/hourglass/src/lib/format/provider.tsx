"use client";

import { createContext, useContext, useMemo } from "react";
import { createFormatter, type Formatter } from "./formatter";
import type { DisplayPrefs } from "./preferences";

const FormatContext = createContext<Formatter | null>(null);

export function FormatProvider({ prefs, children }: React.PropsWithChildren<{ prefs: DisplayPrefs }>) {
  // By value, not by identity: each server render passes a new object with the same preferences.
  const key = JSON.stringify(prefs);
  const formatter = useMemo(() => createFormatter(JSON.parse(key) as DisplayPrefs), [key]);
  return <FormatContext.Provider value={formatter}>{children}</FormatContext.Provider>;
}

/** The signed-in user's formatter, in client components under the app layout. */
export function useFormat(): Formatter {
  const formatter = useContext(FormatContext);
  if (!formatter) throw new Error("useFormat outside FormatProvider");
  return formatter;
}
