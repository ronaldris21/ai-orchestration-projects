// The arguments of `pnpm run pipeline ci`. No value skips anything: a flag can only force a run (CLK-246).
export type CiArgs = { deployTests: "auto" | "always" };

export function parseCiArgs(argv: readonly string[]): CiArgs {
  if (argv.length === 0) return { deployTests: "auto" };
  if (argv.length === 2 && argv[0] === "--deploy-tests" && argv[1] === "always") return { deployTests: "always" };
  throw new Error(`usage: pnpm run pipeline ci [--deploy-tests always] (got "${argv.join(" ")}")`);
}
