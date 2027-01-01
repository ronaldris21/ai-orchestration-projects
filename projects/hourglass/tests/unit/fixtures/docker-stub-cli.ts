// The `docker` of the deploy tests. It records every call, refuses what tests/unit/helpers/docker-policy.ts does not
// allow (exit 97, no state change) and answers the rest from a table. It runs nothing and talks to no daemon: this
// file and the policy import only node:fs and each other (tests/unit/docker-stub-never-execs.test.ts checks that).
// argv: <config.json> <docker argv...>. State lives in the JSON file the config names; one JSON line per call goes to its log.
import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { type PolicyCtx, checkDocker } from "../helpers/docker-policy";

export type StubConfig = { composeFile: string; project: string; services: string[]; liveServices: string[] };
type Paths = { statePath: string; logPath: string };
/** `more`: further containers of the service. A container runs unless `running` is false. */
export type StubContainer = { id: string | null; image: string | null; running?: boolean };
type App = StubContainer & { seq: number; more?: StubContainer[] };
/**
 * Makes the calls of one verb (only those whose arguments contain `asking`, if given) fail with a message, or hang until
 * killed; a hung call first leaves `<state file>.hanging`, so the test's clock knows when to move. `othersAfterMs`: every
 * other call is answered, but only after this long (slow is not hung).
 */
export type StubFault = { verb: "ps" | "inspect" | "image"; asking?: string; hang?: boolean; message?: string; othersAfterMs?: number };
type Db = { id: string; memory: number; swap: number; reservation: number };
type State = { apps: Record<string, App>; dbs: Record<string, Db>; issued: Record<string, string>; images?: string[]; fault?: StubFault };
type Answer = { code: number; out: string; err: string };

const REFUSED = 97;
const DB_LIMITS: Record<string, { mem_limit: string; memswap_limit: string }> = {
  "db-dev": { mem_limit: "134217728", memswap_limit: "268435456" },
  "db-test": { mem_limit: "268435456", memswap_limit: "536870912" },
};
const hex = (n: number) => n.toString(16).padStart(64, "0");

function composeVerb(tokens: readonly string[]): { verb: string; rest: string[] } {
  let i = 0;
  while (tokens[i]?.startsWith("-")) i += 2;
  return { verb: tokens[i] ?? "", rest: tokens.slice(i + 1) };
}

const positionals = (rest: readonly string[], valueFlags: readonly string[]) => rest.filter((t, i) => !t.startsWith("-") && !valueFlags.includes(rest[i - 1] ?? ""));
const valueOf = (rest: readonly string[], flag: string): string | undefined => {
  const i = rest.indexOf(flag);
  return i < 0 ? undefined : rest[i + 1];
};
const ok = (out = ""): Answer => ({ code: 0, out, err: "" });
const missing: Answer = { code: 1, out: "", err: "Error: No such object\n" };

function containerOf(state: State, service: string): string | null {
  return state.apps[service]?.id ?? state.dbs[service]?.id ?? null;
}

const appContainers = (app: App | undefined): StubContainer[] => (app ? [app, ...(app.more ?? [])].filter((c) => c.id) : []);

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function faulty(fault: StubFault, hanging: string): Answer {
  if (fault.hang) {
    writeFileSync(hanging, "");
    sleep(30_000);
  }
  return { code: 1, out: "", err: `${fault.message ?? "fault"}\n` };
}

function up(state: State, rest: readonly string[], tag: string): Answer {
  if (!/^[0-9a-f]{12}$/.test(tag)) return { code: 1, out: "", err: `HGCI_TAG "${tag}" is not 12 hex\n` };
  const [name = ""] = positionals(rest, []);
  const app = state.apps[name];
  if (!app) return { code: 1, out: "", err: "no such service\n" };
  app.seq += 1;
  app.id = hex(0xa0000000 + app.seq * 0x1000 + Object.keys(state.issued).length);
  app.image = `hourglass:${tag}`;
  state.issued[app.id] = name;
  return ok();
}

function inspect(state: State, cfg: StubConfig, rest: readonly string[]): Answer {
  const format = valueOf(rest, "--format");
  const ref = rest.at(-1)!;
  const service = state.issued[ref]!;
  // An app publishes no address here: what answers on one is the case's own server.
  if (format === "{{.State.Running}} {{.Config.Image}}" || format === "{{.State.Running}} {{json .NetworkSettings.Ports}}") {
    const all = Object.values(state.apps).flatMap(appContainers);
    const found = positionals(rest, ["--format"]).map((id) => all.find((c) => c.id === id));
    return found.some((c) => !c) ? missing : ok(found.map((c) => `${c!.running !== false} ${format.includes("Ports") ? "{}" : c!.image}\n`).join(""));
  }
  if (format !== undefined) return missing;
  const db = state.dbs[service];
  if (!db || db.id !== ref) return missing;
  const body = {
    Id: db.id,
    HostConfig: { Memory: db.memory, MemorySwap: db.swap, MemoryReservation: db.reservation, OomScoreAdj: 0 },
    Config: { StopTimeout: null, Labels: { "com.docker.compose.project": cfg.project, "com.docker.compose.service": service } },
    Mounts: [],
    State: { Running: true },
  };
  return ok(`${JSON.stringify([body])}\n`);
}

function update(state: State, rest: readonly string[]): Answer {
  const ref = rest.at(-1)!;
  const db = state.dbs[state.issued[ref]!];
  const flag = (name: string) => Number(valueOf(rest, name) ?? 0);
  if (!db) return missing;
  Object.assign(db, { memory: flag("--memory"), swap: flag("--memory-swap"), reservation: flag("--memory-reservation") });
  return ok(`${ref}\n`);
}

function answer(argv: readonly string[], state: State, cfg: StubConfig & Paths, tag: string): Answer {
  const [verb = "", ...rest] = argv;
  const c = verb === "compose" ? composeVerb(rest) : { verb, rest };
  if (state.fault?.verb === c.verb && argv.join(" ").includes(state.fault.asking ?? "")) return faulty(state.fault, `${cfg.statePath}.hanging`);
  if (state.fault?.othersAfterMs) sleep(state.fault.othersAfterMs);
  if (verb === "image") return state.images?.includes(rest.at(-1)!) ? ok("sha256:0\n") : { code: 1, out: "", err: `Error response from daemon: No such image: ${rest.at(-1)}\n` };
  if (verb === "compose") {
    if (c.verb === "up") return up(state, c.rest, tag);
    if (c.verb === "ps") {
      const service = positionals(c.rest, ["--format"])[0] ?? "";
      const ids = state.apps[service] ? appContainers(state.apps[service]).map((x) => x.id) : [containerOf(state, service)];
      return ok(ids.filter(Boolean).map((id) => `${id}\n`).join(""));
    }
    const services: Record<string, object> = { ...DB_LIMITS };
    for (const app of cfg.services) services[app] = {};
    return ok(`${JSON.stringify({ name: cfg.project, services, volumes: {} })}\n`);
  }
  if (verb === "inspect") return inspect(state, cfg, rest);
  if (verb === "update") return update(state, rest);
  if (verb === "stats") return ok("12.5MiB / 7.75GiB\n");
  const wanted = rest.find((t) => t.startsWith("label=com.docker.compose.service="))?.slice("label=com.docker.compose.service=".length) ?? "";
  const id = containerOf(state, wanted);
  return ok(id ? `${id}\n` : "");
}

function main(): number {
  const [cfgPath = "", ...argv] = process.argv.slice(2);
  if (argv[0] === "__hgci_stub_ident__") {
    process.stdout.write("hgci-stub\n");
    return 0;
  }
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8")) as StubConfig & Paths;
  const state = JSON.parse(readFileSync(cfg.statePath, "utf8")) as State;
  const ctx: PolicyCtx = {
    composeFile: cfg.composeFile,
    project: cfg.project,
    services: new Set(cfg.services),
    liveServices: new Set(cfg.liveServices),
    refs: new Map(Object.entries(state.issued)),
  };
  const reason = checkDocker(argv, ctx);
  const tag = process.env.HGCI_TAG;
  const line = { argv, env: tag === undefined ? {} : { HGCI_TAG: tag }, verdict: reason === null ? "ALLOWED" : "REFUSED", ...(reason === null ? {} : { reason }) };
  appendFileSync(cfg.logPath, `${JSON.stringify(line)}\n`);
  if (reason !== null) {
    process.stderr.write(`REFUSED: ${reason}\n`);
    return REFUSED;
  }
  const a = answer(argv, state, cfg, tag ?? "");
  writeFileSync(`${cfg.statePath}.tmp`, JSON.stringify(state));
  renameSync(`${cfg.statePath}.tmp`, cfg.statePath);
  process.stdout.write(a.out);
  process.stderr.write(a.err);
  return a.code;
}

try {
  process.exitCode = main();
} catch (err) {
  process.stderr.write(`REFUSED: stub error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = REFUSED;
}
