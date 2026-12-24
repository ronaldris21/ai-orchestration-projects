/**
 * A typed wall time on a civil date, as an instant. Read through `Intl` offsets only: date-fns-tz's `fromZonedTime` moves
 * a time the clocks skip without saying so, and which of a doubled time it takes depends on the host's own zone.
 */
import { localDate, localDateTime } from "./zone";

/** How the user reads a clock time ("HH:mm"); `bare` drops AM and PM. */
export type ClockText = (clock: string, bare?: boolean) => string;

const asTyped: ClockText = (clock) => clock;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** What the zone's clocks read at `instant` (a whole second), written as if it were UTC. */
function wallMs(instant: number, timeZone: string): number {
  const format = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const part = Object.fromEntries(format.formatToParts(instant).map((p) => [p.type, Number(p.value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
}

const offset = (instant: number, timeZone: string): number => wallMs(instant, timeZone) - instant;

/** The instants `date` reads `clock` ("HH:mm" or "HH:mm:ss"): one, two (earlier first) when it happens twice, none when the clocks skip it. */
export function wallInstants(date: string, clock: string, timeZone: string): Date[] {
  const wall = Date.parse(`${date}T${clock}Z`);
  const guesses = [wall - DAY_MS, wall + DAY_MS].map((near) => wall - offset(near, timeZone));
  return [...new Set(guesses)]
    .filter((ms) => wallMs(ms, timeZone) === wall)
    .sort((a, b) => a - b)
    .map((ms) => new Date(ms));
}

/** Why a time `wallInstants` has nothing for is refused, naming the jump that skips it. */
export function missingTime(date: string, clock: string, timeZone: string, text: ClockText = asTyped): string {
  const wall = Date.parse(`${date}T${clock}Z`);
  const before = offset(wall - DAY_MS, timeZone);
  const after = offset(wall + DAY_MS, timeZone);
  let [low, high] = [wall - after, wall - before];
  while (high - low > MINUTE_MS) {
    const middle = low + Math.floor((high - low) / (2 * MINUTE_MS)) * MINUTE_MS;
    if (offset(middle, timeZone) === after) high = middle;
    else low = middle;
  }
  const read = (ms: number) => text(new Date(ms).toISOString().slice(11, 16), true);
  return `${text(clock.slice(0, 5))} does not exist on this day: clocks jump from ${read(high + before)} to ${read(high + after)}`;
}

/** One line for each instant whose clock time happens twice that day, saying which of the two it is. */
export function occurrenceNotes(instants: readonly Date[], timeZone: string, text: ClockText = asTyped): string[] {
  return instants.flatMap((at) => {
    const clock = localDateTime(at, timeZone).slice(11);
    const [, second] = wallInstants(localDate(at, timeZone), clock, timeZone);
    if (!second) return [];
    const which = at < second ? "first, before" : "second, after";
    return [`${text(clock.slice(0, 5))} happens twice on this day: using the ${which} the clocks go back`];
  });
}
