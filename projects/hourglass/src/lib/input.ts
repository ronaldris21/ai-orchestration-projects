// Schemas for text and dates a caller sends (CLK-49). Postgres refuses a NUL byte in text (22021), a 500 to the user.
import { z } from "zod";

const CONTROL = /\p{Cc}/u;
const CONTROL_BUT_LINES = /[^\P{Cc}\t\n\r]/gu;
const NO_CONTROL = "Remove the control characters and try again.";

export const line = (max: number, tooLong?: string) => z.string().max(max, tooLong).refine((v) => !CONTROL.test(v), NO_CONTROL);

export const multiline = (max: number, tooLong?: string) =>
  z.string().max(max, tooLong).refine((v) => v.search(CONTROL_BUT_LINES) === -1, NO_CONTROL);

/** Already stored text as a new write accepts it. */
export const stripControls = (text: string): string => text.replace(CONTROL_BUT_LINES, "");

export const boundedDate = (min: Date, max: Date, message: string) => z.date({ error: message }).min(min, message).max(max, message);
