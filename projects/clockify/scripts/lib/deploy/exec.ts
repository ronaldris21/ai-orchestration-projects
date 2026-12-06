// Child-process helpers for the deploy pipeline. Every byte a child prints goes through maskSecrets.
import { spawn } from "node:child_process";
import { maskSecrets } from "../env";

export type RunOptions = {
  cwd?: string;
  /** Extra variables on top of process.env (secrets passed this way never appear in `ps`). */
  env?: Record<string, string | undefined>;
  /** File descriptor for stdin / stdout (dump and restore stream through files, not memory). */
  stdinFd?: number;
  stdoutFd?: number;
  /** Print the child's output (masked) with this prefix. Default: captured only. */
  echo?: string;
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

/** Runs a command to completion. Resolves with its exit code and (masked) output; never throws on a non-zero exit. */
export function run(cmd: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
      stdio: [opts.stdinFd ?? "ignore", opts.stdoutFd ?? "pipe", "pipe"],
    });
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
    child.once("error", reject);
    child.once("close", (code) => resolve({ code: code ?? 1, out, err }));
  });
}

/** Like run, but throws CommandError on a non-zero exit. */
export async function must(cmd: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  const r = await run(cmd, args, opts);
  if (r.code !== 0) throw new CommandError(`${cmd} ${args.join(" ")}`, r);
  return r;
}
