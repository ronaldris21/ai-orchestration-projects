/**
 * Duration parsing, formatting and summing. Durations are integer seconds everywhere.
 * Pure: no DB, no React, no time zone involved.
 */

export const MAX_DURATION_SECONDS = 999 * 3600;

export type DurationParseErrorCode = "empty" | "negative" | "invalid" | "too_large";

export type ParseDurationResult =
  | { ok: true; seconds: number }
  | { ok: false; error: DurationParseErrorCode; message: string };

const MESSAGES: Record<DurationParseErrorCode, string> = {
  empty: "Enter a duration.",
  negative: "Duration can't be negative.",
  invalid: "Use a format like 1:30, 1h 30m, 90m or 1.5.",
  too_large: "Duration can't be longer than 999 hours.",
};

function fail(error: DurationParseErrorCode): ParseDurationResult {
  return { ok: false, error, message: MESSAGES[error] };
}

function done(seconds: number): ParseDurationResult {
  const rounded = Math.round(seconds);
  return rounded > MAX_DURATION_SECONDS ? fail("too_large") : { ok: true, seconds: rounded };
}

const num = (s: string): number => Number(s.replace(",", "."));

/** `1:30`, `1:30:15` (minutes and seconds must be below 60). */
const CLOCK = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/;
/** `1h30m`, `1h 30m`, `90m`, `45s`, `1.5h`, `1,5h`, `2 hours 5 min`. Units in h, m, s order. */
const UNITS =
  /^(?:(\d+(?:[.,]\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+(?:[.,]\d+)?)\s*m(?:in(?:ute)?s?)?)?\s*(?:(\d+(?:[.,]\d+)?)\s*s(?:ec(?:ond)?s?)?)?$/;
/** `1.5`, `1,5`, `.5` = hours. */
const DECIMAL = /^(\d*)[.,](\d+)$/;
/** Clockify-style bare integer: 1-2 digits = hours, 3-4 digits = h:mm. */
const BARE = /^\d+$/;

/**
 * Parse a user-typed duration into integer seconds.
 * Accepts: `1:30`, `1:30:15`, `1h30m`, `1h 30m`, `90m`, `45s`, `1.5` and `1,5` (hours),
 * and a bare integer (`2` = 2h, `130` = 1:30, `1230` = 12:30).
 * Rejects empty input, negatives and anything over 999h.
 */
export function parseDuration(input: string): ParseDurationResult {
  const text = input.trim().toLowerCase();
  if (text === "") return fail("empty");
  if (text.startsWith("-")) return fail("negative");

  let m = CLOCK.exec(text);
  if (m) {
    const [h, min, sec] = [Number(m[1]), Number(m[2]), m[3] === undefined ? 0 : Number(m[3])];
    if (min >= 60 || sec >= 60) return fail("invalid");
    return done(h * 3600 + min * 60 + sec);
  }

  m = DECIMAL.exec(text);
  if (m) return done(num(`${m[1] || "0"}.${m[2]}`) * 3600);

  if (BARE.test(text)) {
    if (text.length <= 2) return done(Number(text) * 3600);
    if (text.length <= 4) {
      const mins = Number(text.slice(-2));
      if (mins >= 60) return fail("invalid");
      return done(Number(text.slice(0, -2)) * 3600 + mins * 60);
    }
    return fail("invalid");
  }

  m = UNITS.exec(text);
  if (m && (m[1] || m[2] || m[3])) {
    const [h, min, sec] = [m[1], m[2], m[3]].map((p) => (p === undefined ? 0 : num(p)));
    return done(h * 3600 + min * 60 + sec);
  }

  return fail("invalid");
}

export type DurationFormat = "full" | "compact" | "decimal";

const pad2 = (n: number): string => String(n).padStart(2, "0");

/**
 * Format integer seconds.
 * - `full`: `h:mm:ss` (`1:30:05`)
 * - `compact`: `h:mm`, rounded to the nearest minute, half up (`1:30`; 59:59 → `1:00`)
 * - `decimal`: hours with two decimals (`1.50`)
 * Hours are never padded and never wrap at 24. Throws RangeError for negative or non-finite input.
 */
export function formatDuration(seconds: number, format: DurationFormat = "full"): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new RangeError(`Duration must be a non-negative finite number of seconds, got ${seconds}`);
  }
  const total = Math.round(seconds);
  switch (format) {
    case "full": {
      const h = Math.floor(total / 3600);
      return `${h}:${pad2(Math.floor((total % 3600) / 60))}:${pad2(total % 60)}`;
    }
    case "compact": {
      const mins = Math.floor((total + 30) / 60);
      return `${Math.floor(mins / 60)}:${pad2(mins % 60)}`;
    }
    case "decimal":
      return (total / 3600).toFixed(2);
  }
}

/** Sum integer seconds exactly. Always sum first, format after. Throws RangeError on non-integers. */
export function sumDurations(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    if (!Number.isSafeInteger(v)) throw new RangeError(`Durations must be integer seconds, got ${v}`);
    total += v;
  }
  return total;
}
