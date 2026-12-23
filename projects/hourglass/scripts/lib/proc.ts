import { spawnSync } from "node:child_process";
import { hostname } from "node:os";

/** True when a process with this pid exists on this machine (EPERM: it exists but belongs to another user). */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export const HOST = hostname();

/** What `ps` reports for a process: pid, 24-character start time (`lstart`) and full command line. */
export type Ident = { pid: number; start: string; command: string };
/** Whether a recorded process is still the one we started: `ours`, `gone`, a pid now `reused` by something else, or `unknown`. */
export type Liveness = "ours" | "gone" | "reused" | "unknown";

const LSTART_LENGTH = 24;

/**
 * Reads a process's identity from `ps`, in a fixed locale and time zone so the start time never changes spelling.
 * `null`: no such process. `"unknown"`: `ps` failed or printed something unreadable, and no caller may act on that.
 */
export function readIdent(pid: number): Ident | null | "unknown" {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const ps = spawnSync("ps", ["-ww", "-p", String(pid), "-o", "lstart=,command="], {
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
    encoding: "utf8",
  });
  if (ps.error || ps.status === null) return "unknown";
  const line = ps.stdout.split("\n")[0] ?? "";
  if (ps.status === 1 && ps.stdout.trim() === "" && ps.stderr.trim() === "") return null;
  if (ps.status !== 0) return "unknown";
  const start = line.slice(0, LSTART_LENGTH);
  const command = line.slice(LSTART_LENGTH).trim();
  if (!/^[A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \d{4}$/.test(start) || command === "") return "unknown";
  return { pid, start, command };
}

/** Pure: is the process `now` still the `recorded` one? Only an exact start time and command line match is `ours`. */
export function classify(recorded: Ident, now: Ident | null | "unknown"): Liveness {
  if (now === null) return "gone";
  if (now === "unknown") return "unknown";
  return now.pid === recorded.pid && now.start === recorded.start && now.command === recorded.command ? "ours" : "reused";
}

export const liveness = (recorded: Ident): Liveness => classify(recorded, readIdent(recorded.pid));
