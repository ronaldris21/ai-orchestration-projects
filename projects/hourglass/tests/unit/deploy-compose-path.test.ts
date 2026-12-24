// The real deploy code (runningImage, swapApp, swapBack, applyLiveMemory) against a stand-in compose target with a
// recording `docker` stub first on PATH. No test here talks to Docker: the stub answers from a table, refuses (exit 97)
// what tests/unit/helpers/docker-policy.ts does not allow, and runs no program (docker-stub-never-execs.test.ts).
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { badTargets } from "./fixtures/bad-targets";
import { hostileCases } from "./fixtures/hostile-cases";
import { readImageCases } from "./fixtures/read-image-cases";
import { type StubCall, installDockerStub, readStubLog, tsxCommand } from "./helpers/docker-stub";

const FIXTURE = fileURLToPath(new URL("./fixtures/compose-path-deploy.ts", import.meta.url));
const TAG_A = "a".repeat(12);
const TAG_B = "b".repeat(12);
const roots: string[] = [];

type Scenario = { code: number; out: string; err: string; calls: StubCall[]; state: { dbs: Record<string, { id: string }> }; result: unknown; file: string; project: string; app: string };

async function scenario(mode: string): Promise<Scenario> {
  const dir = mkdtempSync(join(tmpdir(), "hgci-compose-path-"));
  roots.push(dir);
  const suffix = randomBytes(4).toString("hex");
  const project = `hgci-${suffix}`;
  const app = `app-ci-${suffix}`;
  const file = join(dir, "compose.yml");
  const stub = installDockerStub(dir, { composeFile: file, project, services: [app, `${app}-t`], liveServices: ["db-dev", "db-test"] });
  const t = tsxCommand();
  const child = spawn(t.cmd, [...t.args, FIXTURE, mode, file, project, app, stub.stateFile, stub.logFile], {
    env: { PATH: `${stub.binDir}:/usr/bin:/bin`, HOME: dir, TMPDIR: dir, NODE_ENV: "test" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  child.stdout.on("data", (d: Buffer) => (out += d));
  child.stderr.on("data", (d: Buffer) => (err += d));
  const code = await new Promise<number>((r) => child.once("close", (c) => r(c ?? 1)));
  const line = out.split("\n").find((l) => l.startsWith("RESULT "));
  return {
    code, out, err, file, project, app,
    calls: readStubLog(stub.logFile),
    state: JSON.parse(readFileSync(stub.stateFile, "utf8")) as Scenario["state"],
    result: line ? JSON.parse(line.slice("RESULT ".length)) : null,
  };
}

const isCompose = (c: StubCall, verb: string) => c.argv[0] === "compose" && c.argv.includes(verb);
const mutating = (c: StubCall) => !(c.argv[0] === "compose" ? ["ps", "config"].some((v) => isCompose(c, v)) : ["inspect", "stats", "ps"].includes(c.argv[0]!) || c.argv.slice(0, 2).join(" ") === "image inspect");

/** What a clean deploy run must look like in the stub's log. Empty means it does. */
function problems(calls: readonly StubCall[], s: Pick<Scenario, "file" | "project" | "app" | "state">): string[] {
  const out: string[] = [];
  for (const c of calls) {
    if (c.verdict !== "ALLOWED") out.push(`refused: ${c.argv.join(" ")} (${c.reason})`);
    if (c.argv[0] === "compose" && !(c.argv.join(" ").includes(`-f ${s.file} -p ${s.project} `))) out.push(`compose without -f/-p: ${c.argv.join(" ")}`);
  }
  const ups = calls.filter((c) => isCompose(c, "up"));
  const wantUp = (tag: string) => ["compose", "-f", s.file, "-p", s.project, "--profile", "app", "up", "--detach", "--no-deps", "--force-recreate", s.app].join(" ") + ` #${tag}`;
  const gotUp = ups.map((c) => `${c.argv.join(" ")} #${c.env.HGCI_TAG}`);
  if (JSON.stringify(gotUp) !== JSON.stringify([TAG_A, TAG_B, TAG_A].map(wantUp))) out.push(`up calls: ${gotUp.join(" | ")}`);
  const updates = calls.filter((c) => c.argv[0] === "update");
  const dbIds = Object.values(s.state.dbs).map((d) => d.id).sort();
  if (JSON.stringify(updates.map((c) => c.argv.at(-1)).sort()) !== JSON.stringify(dbIds)) out.push(`update targets: ${updates.map((c) => c.argv.at(-1)).join(",")}`);
  for (const c of updates) if (JSON.stringify(c.argv.filter((a) => a.startsWith("--")).sort()) !== JSON.stringify(["--memory", "--memory-reservation", "--memory-swap"])) out.push(`update flags: ${c.argv.join(" ")}`);
  for (const c of calls.filter(mutating)) if (!isCompose(c, "up") && c.argv[0] !== "update") out.push(`unexpected mutating call: ${c.argv.join(" ")}`);
  return out;
}

let cleanRun: Promise<Scenario> | undefined;
const sharedCleanRun = () => (cleanRun ??= scenario("clean"));

const refusals = (s: Scenario) => s.calls.filter((c) => c.verdict === "REFUSED").map((c) => `REFUSED ${c.argv.join(" ")}: ${c.reason}`).join("\n");

afterAll(() => {
  for (const d of roots) rmSync(d, { recursive: true, force: true });
});

describe("a clean run through the stand-in compose target", () => {
  let run: Scenario;
  beforeAll(async () => {
    run = await sharedCleanRun();
  }, 120_000);

  it("exits 0 and returns what the deploy expects of each step", () => {
    expect(run.code, `${refusals(run)}\n${run.out}${run.err}`).toBe(0);
    const r = run.result as { before: unknown; onA: unknown; back: unknown; memory: string[] };
    expect(r.before).toBeNull();
    expect(r.onA).toBe(`hourglass:${TAG_A}`);
    expect(r.back).toBe(true);
    expect(r.memory[0]).toMatch(/db-test: memory updated live/);
    expect(r.memory[1]).toMatch(/db-test: memory matches compose/);
    expect(r.memory[2]).toMatch(/db-dev: memory updated live/);
  });

  it("every stub call is allowed, names the stand-in's -f and -p, and mutates only through three `up`s and two `update`s", () => {
    expect(run.calls.length).toBeGreaterThan(10);
    expect(problems(run.calls, run)).toEqual([]);
  });
});

describe("a hostile call is refused by the stub and changes nothing", () => {
  let run: Scenario;
  let clean: Scenario;
  const cases = hostileCases({ file: "", project: "", app: "", appId: "", dbId: "", realFile: "" });
  beforeAll(async () => {
    [run, clean] = await Promise.all([scenario("hostile"), sharedCleanRun()]);
  }, 120_000);

  it("ran the whole table", () => {
    expect(run.code, run.out + run.err).toBe(0);
    expect((run.result as unknown[]).length).toBe(cases.length);
  });

  cases.forEach((c, i) => {
    it(c.name, () => {
      const r = (run.result as { name: string; code: number; err: string; stateUnchanged: boolean }[])[i]!;
      expect(r.name).toBe(c.name);
      expect(r.code).toBe(97);
      expect(r.err).toMatch(c.reason);
      expect(r.stateUnchanged).toBe(true);
      const entry = run.calls.slice(-cases.length)[i]!;
      expect(entry.verdict).toBe("REFUSED");
      expect(entry.reason).toMatch(c.reason);
      expect(problems([...clean.calls, entry], clean)).not.toEqual([]);
    });
  });
});

const onlyReads = (calls: readonly StubCall[]) => calls.filter((c) => c.verdict !== "ALLOWED" || mutating(c)).map((c) => c.argv.join(" "));

describe("the deploy knows what production runs, or says why it does not (CLK-297)", () => {
  let run: Scenario;
  beforeAll(async () => {
    run = await scenario("read-image");
  }, 120_000);

  it("ran the whole table, and only read", () => {
    expect(run.code, run.out + run.err).toBe(0);
    expect((run.result as unknown[]).length).toBe(readImageCases.length);
    expect(run.calls.length).toBeGreaterThan(readImageCases.length);
    expect(onlyReads(run.calls)).toEqual([]);
  });

  readImageCases.forEach((c, i) => {
    it(c.name, () => {
      const r = (run.result as { name: string; read: object; prove: object }[])[i]!;
      const refusal = (reason: RegExp) => ({ reason: expect.stringMatching(reason) });
      expect(r.name).toBe(c.name);
      expect(r.read).toEqual(typeof c.read === "string" ? { sha: c.read } : refusal(c.read));
      const prove = c.prove ?? (c.read as RegExp);
      expect(r.prove).toEqual(prove instanceof RegExp ? refusal(prove) : prove);
    });
  });
});

describe("preflight when app-test cannot be read", () => {
  it("warns, goes on with production's facts, and only reads", async () => {
    const run = await scenario("preflight");
    expect(run.code, run.out + run.err).toBe(0);
    const { answer, logged } = run.result as { answer: object; logged: string[] };
    expect(answer).toEqual({ prevTest: "", prevProd: TAG_A, summary: `old app hourglass:${TAG_A}: image and commit present, 5 migrations recorded, addresses ours or free` });
    expect(logged).toEqual([expect.stringMatching(/^!! app-ci-\S+-t unreadable: .*hourglass:latest.*; no swap-back for testing in this run$/)]);
    expect(onlyReads(run.calls)).toEqual([]);
  }, 120_000);
});

describe("a bad compose target is refused before any docker call", () => {
  let run: Scenario;
  const cases = badTargets("/x").flatMap((c) => ["swapApp", "runningImage"].map((fn) => ({ fn, name: c.name })));
  beforeAll(async () => {
    run = await scenario("bad-target");
  }, 120_000);

  it("ran every case", () => {
    expect(run.code, run.out + run.err).toBe(0);
    expect((run.result as unknown[]).length).toBe(cases.length);
    expect(run.calls).toEqual([]);
  });

  cases.forEach((c, i) => {
    it(`${c.fn}: ${c.name}`, () => {
      const r = (run.result as { name: string; fn: string; message: string | null; newCalls: number }[])[i]!;
      expect([r.fn, r.name]).toEqual([c.fn, c.name]);
      expect(r.message).toMatch(/^refusing compose target/);
      expect(r.newCalls).toBe(0);
    });
  });
});
