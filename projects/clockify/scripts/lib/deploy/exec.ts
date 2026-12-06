// Child-process helpers for the deploy pipeline. Every byte a child prints goes through maskSecrets.
//
// Every child is tracked until it exits. A run can bind a stop signal (the deploy binds "lock lost or interrupted"):
// when it fires, each running child gets SIGTERM (SIGKILL after 10 s) and its run rejects with the signal's reason, and
// new runs refuse to start. waitForChildren() lets an interrupt handler wait until nothing is in flight before it puts
// production back.
import { type ChildProcess, spawn } from "node:child_process";
import { maskSecrets } from "../env";

const inFlight = new Map<ChildProcess, Promise<void>>();
let boundSignal: AbortSignal | null = null;

/** Sets the stop signal every later run uses unless it passes its own `signal`. Pass null to clear it. */
export function bindStopSignal(signal: AbortSignal | null): void {
  boundSignal = signal;
}

/** Throws the bound stop signal's reason if it has fired. For in-process waits (health polling) between children. */
export function throwIfStopped(): void {
  boundSignal?.throwIfAborted();
}

/** Whether a stop signal is bound (false while a recovery runs). */
export const stoppable = (): boolean => boundSignal !== null;

/** Resolves once every child started so far has exited. */
export async function waitForChildren(): Promise<void> {
  while (inFlight.size > 0) await Promise.all(inFlight.values());
}

const KILL_GRACE_MS = 10_000;

export type RunOptions = {
  cwd?: string;
  /** Extra variables on top of process.env (secrets passed this way never appear in `ps`). */
  env?: Record<string, string | undefined>;
  /** File descriptor for stdin / stdout (dump and restore stream through files, not memory). */
  stdinFd?: number;
  stdoutFd?: number;
  /** Print the child's output (masked) with this prefix. Default: captured only. */
  echo?: string;
  /** Stops the child when it fires. Default: the signal from bindStopSignal; null runs regardless (recovery). */
  signal?: AbortSignal | null;
};

export type RunResult = { code: number; out: string; err: string };

export class CommandError extends Error {
  constructor(
    readonly cmd: string,
    readonly result: RunResult,
  ) {
    const tail = (result.err || result.out).trim().split("\n").slice(-15).join("\n");
    super(maskSecrets(`\`${cmd}\` exited with ${result.code}${tail ? `:\n${tail}` : ""}`));
  }
}

/**
 * Runs a command to completion. Resolves with its exit code and (masked) output; never throws on a non-zero exit.
 * Rejects with the stop signal's reason if the signal fires (the child is killed and awaited first).
 */
export function run(cmd: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  const signal = opts.signal === undefined ? boundSignal : opts.signal;
  if (signal?.aborted) return Promise.reject(signal.reason);
  let markExited!: () => void;
  const exited = new Promise<void>((r) => (markExited = r));
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
      stdio: [opts.stdinFd ?? "ignore", opts.stdoutFd ?? "pipe", "pipe"],
    });
    inFlight.set(child, exited);
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS);
    };
    signal?.addEventListener("abort", stop, { once: true });
    const done = () => {
      signal?.removeEventListener("abort", stop);
      clearTimeout(killTimer);
      inFlight.delete(child);
      markExited();
    };
    let out = "";
    let err = "";
    const sink = (which: "out" | "err") => (chunk: Buffer) => {
      const text = maskSecrets(chunk.toString());
      if (which === "out") out += text;
      else err += text;
      if (opts.echo !== undefined) {
        for (const line of text.split("\n")) if (line.trim()) process.stdout.write(`${opts.echo}${line}\n`);
      }
    };
    child.stdout?.on("data", sink("out"));
    child.stderr?.on("data", sink("err"));
    child.once("error", (e) => {
      done();
      reject(e);
    });
    child.once("close", (code) => {
      done();
      if (signal?.aborted) reject(signal.reason);
      else resolve({ code: code ?? 1, out, err });
    });
  });
}

/** Like run, but throws CommandError on a non-zero exit. */
export async function must(cmd: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  const r = await run(cmd, args, opts);
  if (r.code !== 0) throw new CommandError(`${cmd} ${args.join(" ")}`, r);
  return r;
}
