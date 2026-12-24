// Child-process helpers for the deploy pipeline. Every byte a child prints goes through maskSecrets.
//
// Every child is tracked until it exits. A run binds a stop signal (the deploy binds "lock lost or interrupted"):
// when it fires, each running child gets SIGTERM (SIGKILL after 10 s), its run rejects with the signal's reason, and
// every later run refuses to start. The stop is sticky: nothing unbinds a fired signal. Only code inside
// inRecovery() (putting production back) may still start commands; they are tracked like any other.
// waitForChildren() waits until nothing is in flight.
import { AsyncLocalStorage } from "node:async_hooks";
import { type ChildProcess, spawn } from "node:child_process";
import { maskSecrets } from "../env";

const inFlight = new Map<ChildProcess, Promise<void>>();
let boundSignal: AbortSignal | null = null;
const recovery = new AsyncLocalStorage<true>();

/** Sets the stop signal every later run uses. A signal that has fired stays bound: the stop is sticky. */
export function bindStopSignal(signal: AbortSignal | null): void {
  if (boundSignal?.aborted) return;
  boundSignal = signal;
}

/** Runs `fn` as a recovery: its commands run although the run was stopped (they are still tracked and awaited). */
export const inRecovery = <T>(fn: () => Promise<T>): Promise<T> => recovery.run(true, fn);

const activeSignal = (): AbortSignal | null => (recovery.getStore() ? null : boundSignal);

/** Throws the stop signal's reason if it has fired (outside a recovery). For in-process waits between children. */
export function throwIfStopped(): void {
  activeSignal()?.throwIfAborted();
}

/** Whether a command started here can be stopped (false inside a recovery). */
export const stoppable = (): boolean => activeSignal() !== null;

/** Resolves once every child started so far has exited. */
export async function waitForChildren(): Promise<void> {
  while (inFlight.size > 0) await Promise.all(inFlight.values());
}

/** How long a killed child gets to exit after SIGTERM before SIGKILL. */
export const KILL_GRACE_MS = 10_000;
/** After the child exits, how long its stdio may stay open (held by a grandchild) before it is cut off. */
const STDIO_DRAIN_MS = 2_000;

export type RunOptions = {
  cwd?: string;
  /** Extra variables on top of process.env (secrets passed this way never appear in `ps`). */
  env?: Record<string, string | undefined>;
  /** Default true. False: the child gets exactly `env` (undefined values dropped) and none of this process's variables. */
  inheritEnv?: boolean;
  /** File descriptor for stdin / stdout (dump and restore stream through files, not memory). */
  stdinFd?: number;
  stdoutFd?: number;
  /** Print the child's output (masked) with this prefix. Default: captured only. */
  echo?: string;
  /** Stops the child when it fires. Default: the bound stop signal, or none inside inRecovery(). */
  signal?: AbortSignal | null;
  /** Kills the child after this long; its run rejects with a `TimeoutError`. A stop that fires first keeps its own reason. */
  timeoutMs?: number;
};

function childEnv(opts: RunOptions): NodeJS.ProcessEnv {
  const merged: Record<string, string | undefined> = { ...(opts.inheritEnv === false ? {} : process.env), ...opts.env };
  return Object.fromEntries(Object.entries(merged).filter((e) => e[1] !== undefined)) as NodeJS.ProcessEnv;
}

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
  const stopSignal = opts.signal === undefined ? activeSignal() : opts.signal;
  const signal = opts.timeoutMs === undefined ? stopSignal : AbortSignal.any([...(stopSignal ? [stopSignal] : []), AbortSignal.timeout(opts.timeoutMs)]);
  if (signal?.aborted) return Promise.reject(signal.reason);
  let markExited!: () => void;
  const exited = new Promise<void>((r) => (markExited = r));
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: childEnv(opts),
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
    let settled = false;
    let drainTimer: ReturnType<typeof setTimeout> | undefined;
    const settle = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(drainTimer);
      done();
      if (signal?.aborted) reject(signal.reason);
      else resolve({ code: code ?? 1, out, err });
    };
    child.once("error", (e) => {
      if (settled) return;
      settled = true;
      done();
      reject(e);
    });
    // "close" waits for the child's stdio to close too. A grandchild that inherited it and hangs (seen: a
    // `docker-credential-desktop get` left behind by buildx) would keep it open forever, so once the child itself
    // has exited, its output gets a short grace to drain and is then cut off.
    child.once("exit", (code) => {
      drainTimer = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        settle(code);
      }, STDIO_DRAIN_MS);
    });
    child.once("close", (code) => settle(code));
  });
}

/** Like run, but throws CommandError on a non-zero exit. */
export async function must(cmd: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  const r = await run(cmd, args, opts);
  if (r.code !== 0) throw new CommandError(`${cmd} ${args.join(" ")}`, r);
  return r;
}
