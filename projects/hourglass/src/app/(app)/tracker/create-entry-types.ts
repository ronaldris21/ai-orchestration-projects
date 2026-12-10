import type { TimerActionResult } from "./timer-types";

/** What a manual add asks about before saving (CLK-184), as the browser gets it: instants are ISO strings. */
export type ConcernsWire = { future: boolean; overlap: { count: number; from: string; to: string } | null };

export type CreateEntryResult =
  | TimerActionResult<{ durationSeconds: number }>
  | { ok: false; code: "confirm"; error: string; concerns: ConcernsWire };
