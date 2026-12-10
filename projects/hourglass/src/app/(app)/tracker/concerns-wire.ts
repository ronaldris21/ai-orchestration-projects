import type { Concerns } from "@/lib/time";
import type { TimerActionResult } from "./timer-types";

/** What a time write asks about before saving (CLK-184, CLK-219), as the browser gets it: instants are ISO strings. */
export type ConcernsWire = {
  future: boolean;
  overlap: { count: number; entries: { description: string; startedAt: string; endedAt: string }[] } | null;
};

/** An action's answer: saved or refused like any timer action, or not saved yet because the server wants a yes first. */
export type Confirmable<T> = TimerActionResult<T> | { ok: false; code: "confirm"; error: string; concerns: ConcernsWire };

export const toConcernsWire = ({ future, overlap }: Concerns): ConcernsWire => ({
  future,
  overlap: overlap && { count: overlap.count, entries: overlap.entries.map((e) => ({ description: e.description, startedAt: e.startedAt.toISOString(), endedAt: e.endedAt.toISOString() })) },
});

export const fromConcernsWire = ({ future, overlap }: ConcernsWire): Concerns => ({
  future,
  overlap: overlap && { count: overlap.count, entries: overlap.entries.map((e) => ({ description: e.description, startedAt: new Date(e.startedAt), endedAt: new Date(e.endedAt) })) },
});
