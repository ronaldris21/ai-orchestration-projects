// pnpm hg: drive Hourglass from the command line. Every call prints one JSON object on stdout. See USAGE in hg/args.ts.
import { USAGE, parseArgs } from "./hg/args";
import { run } from "./hg/driver";
import { type Output, fail, toJson } from "./hg/output";
import { knownSecrets } from "./hg/secrets";

const argv = process.argv.slice(2);
if (argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") {
  console.log(JSON.stringify({ ok: true, command: "help", usage: USAGE.split("\n") }));
  process.exit(0);
}

const parsed = parseArgs(argv, process.env);
const secrets = knownSecrets();
let output: Output;
let code: number;
if (!parsed.ok) {
  output = fail(parsed.error, undefined, { usage: USAGE.split("\n") });
  code = 2;
} else {
  output = await run(parsed.invocation, secrets).catch((err: Error) => fail(err.message.split("\n")[0]));
  code = output.ok ? 0 : 1;
}
process.stdout.write(`${toJson(output, secrets)}\n`);
process.exit(code);
