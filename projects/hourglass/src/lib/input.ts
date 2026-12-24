// The schemas behind everything a caller can send (CLK-49). Every string is bounded and refuses control characters:
// Postgres refuses a NUL byte in text (22021), which would reach the user as a 500.
import { z } from "zod";

const CONTROL = /\p{Cc}/u;
/** Control characters other than tab, line feed and carriage return, which a multi-line field keeps. */
const CONTROL_BUT_LINES = /[^\P{Cc}\t\n\r]/gu;
const NO_CONTROL = "Remove the control characters and try again.";

/** A single-line string of at most `max` characters. */
export const line = (max: number, tooLong?: string) => z.string().max(max, tooLong).refine((v) => !CONTROL.test(v), NO_CONTROL);

/** A string of at most `max` characters that may hold tabs and newlines. */
export const multiline = (max: number, tooLong?: string) =>
  z.string().max(max, tooLong).refine((v) => v.search(CONTROL_BUT_LINES) === -1, NO_CONTROL);

/** Already stored text as a new write accepts it. */
export const stripControls = (text: string): string => text.replace(CONTROL_BUT_LINES, "");

/** A date between `min` and `max`, both included. */
export const boundedDate = (min: Date, max: Date, message: string) => z.date({ error: message }).min(min, message).max(max, message);
