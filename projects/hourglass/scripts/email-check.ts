// pnpm email:check --env <environment> --to <address> (CLK-452, docs/operations.md "Email"): sends one message with the
// settings in .env.<environment>, so a wrong key or an unverified domain shows before a deploy. It prints no setting; only
// a usage error repeats what was typed.
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { httpSender, readEmailSettings, renderEmail } from "../src/server/email";
import { parseOptions } from "./lib/command-args";
import { APP_ENVS, type AppEnv, maskSecrets, readEnvFile } from "./lib/env";

const USAGE = `usage: pnpm email:check --env <${APP_ENVS.join("|")}> --to <your own address>`;
const TIMEOUT_MS = 10_000;
/** After these the request may have reached the provider. */
const UNSURE = new Set(["timeout", "network", "bad-answer"]);
/** The one shape of a provider's id that is printed: it can hold no address and no sentence. */
const PRINTABLE_ID = /^[\w-]{1,100}$/;

type Deps = { readEnv?: (env: AppEnv) => Record<string, string>; fetchFn?: typeof fetch; print?: (line: string) => void };

function parseArgs(args: readonly string[]): { env: AppEnv; to: string } | string {
  const options = parseOptions(args, {
    "--env": { kind: "value", takes: `one of ${APP_ENVS.join(", ")}`, accepts: APP_ENVS },
    "--to": { kind: "value", takes: "one address", accepts: /^[^\s@,<>]+@[^\s@,<>]+$/ },
  });
  if (typeof options === "string") return options;
  const env = options.get("--env")?.[0] as AppEnv | undefined;
  const to = options.get("--to")?.[0];
  return env && to ? { env, to } : "--env and --to are both needed";
}

/** 0: the provider accepted the message. 1: it did not say so. 2: the command was wrong, and nothing was read. */
export async function emailCheck(args: readonly string[], d: Deps = {}): Promise<number> {
  const { readEnv = readEnvFile, fetchFn, print = console.log } = d;
  const secrets: string[] = [];
  const say = (line: string) => print(maskSecrets(line, secrets));
  const parsed = parseArgs(args);
  if (typeof parsed === "string") {
    say(`${parsed}\n${USAGE}`);
    return 2;
  }
  const { env, to } = parsed;
  try {
    const vars = readEnv(env);
    secrets.push(vars.EMAIL_HTTP_KEY?.trim() ?? "");
    // Nothing is turned on here: production still says that it refuses the mailbox, as the app would.
    const settings = readEmailSettings(vars, { mailboxAllowed: env !== "production" });
    if (settings.transport !== "http") {
      say(`Nothing to check: EMAIL_TRANSPORT in .env.${env} is ${settings.transport}. Only http has a provider.`);
      return 1;
    }
    const message = renderEmail(
      { subject: "Email check", paragraphs: [`This message checks the email settings of the ${env} environment.`], footer: "Sent by pnpm email:check." },
      { appName: "Hourglass", origin: "" },
    );
    const result = await httpSender(settings, fetchFn)({ to, ...message }, { id: randomUUID(), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (result.ok) {
      const id = PRINTABLE_ID.test(result.providerId ?? "") ? ` (id ${result.providerId})` : "";
      say(`The provider accepted the message${id}. Check that it arrives.`);
      return 0;
    }
    const then = result.retry ? "The app would try again until the message expires." : "The app would give up on this message.";
    const what = UNSURE.has(result.code)
      ? `No clear answer: ${result.code}. The message may have been sent: look for it before you run this again, which sends another.`
      : `Not sent: ${result.code}.`;
    say(`${what} ${then} The codes are in docs/operations.md, "Email".`);
    return 1;
  } catch (err) {
    say(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await emailCheck(process.argv.slice(2));
}
