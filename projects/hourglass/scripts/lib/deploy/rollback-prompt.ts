// What `rollback --env production --to <sha12>` shows and asks (CLK-297). The owner's cutover runbook quotes these texts.
import { createInterface } from "node:readline";
import { imageRef } from "./docker";
import { tagOf, utcMinute } from "./history";

export type RollbackFacts = {
  /** The commit production runs, or "" and why nobody can tell. */
  current: string;
  reason: string;
  target: string;
  deployedAt: string;
  /** Migrations the database records; null when it doesn't answer, which must not hold up an emergency. */
  recorded: number | null;
  builtFor: number;
  tested: boolean;
};

export function rollbackSummary(f: RollbackFacts): string {
  const database = f.recorded === null ? "its migrations could not be read" : `it has ${f.recorded} migrations, ${tagOf(f.target)} was built for ${f.builtFor}.`;
  return [
    `Production runs now: ${f.current ? imageRef(f.current) : `unknown, ${f.reason}`}`,
    `It will be put on:   ${imageRef(f.target)}, last deployed ${utcMinute(f.deployedAt)}`,
    `The database is not changed: ${database}`,
    ...(f.tested ? [] : ["NOT TESTED on this database."]),
  ].join("\n");
}

export type Terminal = { isTTY: boolean; ask: (question: string) => Promise<string> };

export const terminal = (): Terminal => ({
  isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  ask: (question) =>
    new Promise((resolve) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      rl.once("close", () => resolve("")); // Ctrl-C and Ctrl-D
      rl.question(question, (answer) => {
        resolve(answer);
        rl.close();
      });
    }),
});

/** True only when a person at a terminal types `production`. */
export async function confirmRollback(summary: string, io: Terminal): Promise<boolean> {
  return io.isTTY && (await io.ask(`${summary}\nType production to continue: `)).trim() === "production";
}
