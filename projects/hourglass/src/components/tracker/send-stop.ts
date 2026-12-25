import type { TimerActionResult } from "@/app/(app)/tracker/timer-types";
import { msSincePress, STOP_ANSWER_LIMIT_MS, STOP_EDITS_WAIT_MS, STOP_MAX_TRANSIT_MS, type StopIntent } from "@/lib/stop-intent";
import type { Clock } from "./use-elapsed";

export type StopAnswer = TimerActionResult<{ durationSeconds: number | null; discarded: boolean }>;

export const NO_ANSWER: StopAnswer = { ok: false, code: "conflict", error: "No answer from the server, so your timer may still be running. Press Stop again." };
export const SIGNED_OUT: StopAnswer = { ok: false, code: "conflict", error: "You're signed out, so Stop did nothing. Log in in a new tab, then press Stop again." };

/** The server's clock minus this browser's, in ms. Null until something said what time it is there. */
let serverAhead: number | null = null;

const aheadBy = (serverNow: unknown, clock: Clock): number | null => {
  const ahead = typeof serverNow === "string" ? Date.parse(serverNow) - clock.now() : NaN;
  return Number.isNaN(ahead) ? null : ahead;
};

/** Keeps the largest `serverNow - now` seen: a slow page only makes it too small, never too large. */
export function noteServerClock(serverNow: string, clock: Clock): void {
  const ahead = aheadBy(serverNow, clock);
  if (ahead !== null) serverAhead = Math.max(serverAhead ?? ahead, ahead);
}

/** Edits of the running timer with no answer yet, from any screen. Actions wait for each other, but Stop isn't one. */
const edits = new Set<Promise<unknown>>();

/** An edit of the running timer that a Stop must not overtake. */
export function timerEdit<T>(answer: Promise<T>): Promise<T> {
  edits.add(answer);
  return answer.finally(() => edits.delete(answer));
}

type Answer = { ok?: unknown; code?: unknown; serverNow?: unknown } | null;
const CODES: unknown[] = ["not_found", "invalid", "conflict"];
const isStopAnswer = (a: Answer): a is StopAnswer => a?.ok === true || (a?.ok === false && CODES.includes(a.code));

async function post(press: StopIntent, clock: Clock, description: string | undefined, signal: AbortSignal): Promise<Answer> {
  const now = clock.now();
  const sentAt = serverAhead === null ? null : Math.round(now + serverAhead);
  const response = await fetch("/tracker/stop", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: press.id, agoMs: msSincePress(press, now), sentAt, description }),
    redirect: "manual", // the only one is to the login page
    signal,
  });
  return response.type === "opaqueredirect" ? SIGNED_OUT : ((await response.json()) as Answer);
}

/**
 * One Stop, after the edits made before it, and 10 s in all from then on. No answer, or one that isn't ours, is NO_ANSWER; it never rejects.
 *
 * The server refuses a Stop that was long on its way, which it tells from the send time on its own clock. When this
 * browser had that clock wrong the refusal says what time it is, and the same press is sent once more. A copy that
 * really was late has nobody waiting for its answer, so it stays refused.
 */
export async function sendStop(press: StopIntent, clock: Clock, description?: string): Promise<StopAnswer> {
  if (edits.size > 0) await Promise.race([Promise.all(edits), new Promise((done) => setTimeout(done, STOP_EDITS_WAIT_MS))]);
  const signal = AbortSignal.timeout(STOP_ANSWER_LIMIT_MS);
  const firstSent = clock.now();
  try {
    let answer = await post(press, clock, description, signal);
    if (answer?.code === "late") {
      serverAhead = aheadBy(answer.serverNow, clock);
      if (clock.now() - firstSent > STOP_MAX_TRANSIT_MS) return NO_ANSWER;
      answer = await post(press, clock, description, signal);
    }
    return isStopAnswer(answer) ? answer : NO_ANSWER;
  } catch {
    return NO_ANSWER;
  }
}
