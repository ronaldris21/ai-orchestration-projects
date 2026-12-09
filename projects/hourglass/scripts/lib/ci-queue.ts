// The line in front of the CI slots (CLK-166): one file per waiting `pnpm pipeline ci`, named `<class>-<ms>-<pid>`, so the
// plain string order of the names is the service order. The advisory locks stay the mutex; the queue only decides which
// waiter may try them. A ticket dies with its process (pid check), so a crashed waiter never blocks the line.
import { linkSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pidAlive as realPidAlive } from "./proc";

/** Service classes in order; the index is the class digit in a ticket name. `CI_PRIORITY` picks one. */
export const PRIORITIES = ["release", "base-round", "normal"] as const;
export type Priority = (typeof PRIORITIES)[number];

/** A ticket from another host cannot be pid-checked here, so it expires by age instead. */
export const DEAD_HOST_TICKET_MS = 24 * 60 * 60 * 1000;

const NAME = new RegExp(`^([0-${PRIORITIES.length - 1}])-(\\d{15})-(\\d+)$`);

export type Ticket = { name: string; cls: number; at: number; pid: number };
export type QueueEnv = { host: string; now: () => number; pidAlive?: (pid: number) => boolean };

export function parsePriority(raw: string | undefined): Priority {
  if (raw === undefined || raw === "") return "normal";
  const found = PRIORITIES.find((p) => p === raw);
  if (!found) throw new Error(`CI_PRIORITY ${JSON.stringify(raw)} is not one of ${PRIORITIES.join(", ")} (or unset)`);
  return found;
}

export const ticketName = (cls: number, at: number, pid: number): string => `${cls}-${String(at).padStart(15, "0")}-${pid}`;

export function parseTicketName(name: string): Ticket | null {
  const m = NAME.exec(name);
  return m ? { name, cls: Number(m[1]), at: Number(m[2]), pid: Number(m[3]) } : null;
}

export type JoinInput = { priority: Priority; pid: number; at: number; host: string; branch: string; sha: string };

/**
 * Writes the ticket atomically: the body goes to a temp file, which is then linked to the ticket name, so a reader never
 * sees a half-written ticket and a name that is taken (two waiters in one process in the same millisecond) is never
 * overwritten: the later waiter takes the next millisecond.
 */
export function joinQueue(dir: string, input: JoinInput): Ticket {
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.tmp-${input.pid}-${Math.random().toString(36).slice(2)}`);
  writeFileSync(tmp, JSON.stringify({ pid: input.pid, host: input.host, branch: input.branch, sha: input.sha }));
  const cls = PRIORITIES.indexOf(input.priority);
  try {
    for (let at = input.at; ; at++) {
      const name = ticketName(cls, at, input.pid);
      try {
        linkSync(tmp, join(dir, name));
        return { name, cls, at, pid: input.pid };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
    }
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function leaveQueue(dir: string, name: string): void {
  rmSync(join(dir, name), { force: true });
}

type Body = { host?: string; branch?: string };

function readBody(dir: string, name: string): Body {
  try {
    const body = JSON.parse(readFileSync(join(dir, name), "utf8")) as { host?: unknown; branch?: unknown };
    return { host: typeof body.host === "string" ? body.host : undefined, branch: typeof body.branch === "string" ? body.branch : undefined };
  } catch {
    return {};
  }
}

function isLive(t: Ticket, host: string | undefined, env: QueueEnv): boolean {
  if ((host ?? env.host) === env.host) return (env.pidAlive ?? realPidAlive)(t.pid);
  return env.now() - t.at < DEAD_HOST_TICKET_MS;
}

export type Waiting = Ticket & { branch?: string };

/** The waiting tickets in service order: class, then arrival, then pid. Tickets of dead waiters are deleted on the way. */
export function liveTickets(dir: string, env: QueueEnv): Waiting[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const live: Waiting[] = [];
  for (const name of names) {
    const t = parseTicketName(name);
    if (!t) continue;
    const body = readBody(dir, name);
    if (isLive(t, body.host, env)) live.push({ ...t, branch: body.branch });
    else leaveQueue(dir, name);
  }
  return live.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function queuePosition(live: Waiting[], name: string): { position: number; total: number } | null {
  const i = live.findIndex((t) => t.name === name);
  return i < 0 ? null : { position: i + 1, total: live.length };
}

/** The waiter right in front of this ticket, for the log line, or null at the front. */
export function ticketAhead(live: Waiting[], name: string): Waiting | null {
  const i = live.findIndex((t) => t.name === name);
  return live[i - 1] ?? null;
}
