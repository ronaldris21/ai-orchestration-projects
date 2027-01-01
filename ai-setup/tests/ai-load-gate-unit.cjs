"use strict";
// Unit cases for lib/load-gate/core.cjs, run by ai-load-gate-cases.sh. Prints ok/FAIL per case; exits 1 on any FAIL.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const core = require(path.join(process.argv[2], "lib", "load-gate", "core.cjs"));

let failed = false;
function t(name, cond, detail) {
  if (!cond) failed = true;
  console.log(`${cond ? "ok   " : "FAIL "} ${name}${!cond && detail !== undefined ? ` :: ${JSON.stringify(detail)}` : ""}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// decide: above, at, below, explicit, unreadable
let d = core.decide({ load: 21, cores: 10 });
t("decide 21 on 10 cores denies, threshold 20", d.verdict === "deny" && d.threshold === 20, d);
d = core.decide({ load: 20, cores: 10 });
t("decide at threshold allows", d.verdict === "allow" && d.threshold === 20, d);
t("decide 19.9 allows", core.decide({ load: 19.9, cores: 10 }).verdict === "allow");
d = core.decide({ load: 6, cores: 10, maxLoadAvg: 5 });
t("decide explicit maxLoadAvg 5 denies 6", d.verdict === "deny" && d.threshold === 5, d);
for (const [label, io] of [["NaN load", { load: NaN, cores: 10 }], ["zero cores", { load: 5, cores: 0 }], ["null load", { load: null, cores: 10 }], ["win32 [0] load", { load: 0, cores: 10 }]]) {
  d = core.decide(io);
  t(`decide ${label} allows with an unreadable warning`, d.verdict === "allow" && /unreadable/.test(d.warning || ""), d);
}

// denyMessage
let m = core.denyMessage({ runner: "vitest", load: 21.34, threshold: 20, cores: 10, source: "cores", stateDir: "/s" });
t("deny message names load, threshold, source and the sanctioned route",
  m.includes("1-min load 21.3 > maxLoadAvg 20 (2 x 10 cores)") && m.includes("`pnpm pipeline ci`") && m.startsWith("ai-load-gate: refused vitest run"), m);
m = core.denyMessage({ runner: "playwright", load: 3, threshold: 2, cores: 10, source: "project", stateDir: "/s" });
t("deny message names the project config source", m.includes("(from .ai-setup/config.json)"), m);
m = core.denyMessage({ runner: "vitest", load: 3, threshold: 2, cores: 10, source: "host", stateDir: "/s" });
t("deny message names the host override", m.includes("(from host override /s/config.json)"), m);

// isExempt on verbatim ancestor command lines
const re = core.readConfig(os.tmpdir() + "/does-not-exist-" + process.pid).exempt;
const chain = (...cmds) => new Map(cmds.map((command, i) => [i + 2, { ppid: i + 3 > cmds.length + 1 ? 1 : i + 3, command }]));
const sh = "/bin/sh -c tsx scripts/pipeline.ts deploy";
const tsx = "node /x/node_modules/tsx/dist/cli.mjs scripts/pipeline.ts deploy";
const child = "node --require /x/tsx/dist/preflight.cjs --import file:///x/tsx/dist/loader.mjs scripts/pipeline.ts ci";
t("exempt: tsx cli node line", core.isExempt(chain(tsx), 2, re) === true);
t("exempt: tsx child node line", core.isExempt(chain(child), 2, re) === true);
t("exempt: the sh wrapper alone is not a node ancestor", core.isExempt(chain(sh), 2, re) === false);
t("exempt: sh wrapper counts through its node child", core.isExempt(chain("pnpm run x", child, sh), 2, re) === true);
t("exempt: cd --once", core.isExempt(chain("node /p/scripts/pipeline.ts cd --once"), 2, re) === true);
t("exempt: rollback", core.isExempt(chain("node scripts/pipeline.mjs rollback"), 2, re) === true);
for (const bad of ["node scripts/pipeline.ts preview", "node scripts/other.mjs ci", "node myscripts/pipeline.ts ci", "/bin/zsh -c echo scripts/pipeline.ts ci; npx vitest", "node scripts/pipeline.ts ci-x"]) {
  t(`not exempt: ${bad}`, core.isExempt(chain(bad), 2, re) === false);
}
const spaced = "/Users/a b/.nvm/versions/node/v24/bin/node";
t("exempt: a node path with a space is not a node ancestor by pattern alone", core.isExempt(chain(`${spaced} /x/tsx/cli.mjs scripts/pipeline.ts ci`), 2, re) === false);
t("exempt: a node path with a space counts when it is the runner's own node", core.isExempt(chain(`${spaced} /x/tsx/cli.mjs scripts/pipeline.ts ci`), 2, re, [spaced]) === true);
t("exempt: a forged /node word in a shell line does not count", core.isExempt(chain("/bin/zsh -c echo /x/node scripts/pipeline.ts ci; npx vitest"), 2, re, [spaced]) === false);
t("exempt: unknown table is null", core.isExempt(null, 2, re) === null);
t("exempt: a cyclic table ends, as unknown", core.isExempt(new Map([[2, { ppid: 3, command: "a" }], [3, { ppid: 2, command: "b" }]]), 2, re) === null);

// detectRunner: silent and non-throwing
const pkgs = {
  "/n/vitest/package.json": { name: "vitest", bin: { vitest: "./vitest.mjs" } },
  "/n/pw/package.json": { name: "@playwright/test", bin: { playwright: "cli.js" } },
  "/n/next/package.json": { name: "next", bin: { next: "./dist/bin/next" } },
  "/n/str/package.json": { name: "vitest", bin: "cli.js" },
  "/n/other/package.json": { name: "not-a-runner" },
};
const base = {
  argv: ["node", "/n/vitest/vitest.mjs", "run"], execArgv: [], hasIpc: false, isMainThread: true,
  realpath: (p) => p, readPkg: (f) => pkgs[f] || null,
};
const det = (o) => core.detectRunner({ ...base, ...o });
t("detect vitest run", det({}) === "vitest");
t("detect vitest with no args (watch)", det({ argv: ["node", "/n/vitest/vitest.mjs"] }) === "vitest");
t("detect nested file inside the package", det({ argv: ["node", "/n/vitest/dist/cli.js", "run"] }) === "vitest");
t("detect playwright test", det({ argv: ["node", "/n/pw/cli.js", "test", "--x"] }) === "playwright");
t("detect playwright --config x test", det({ argv: ["node", "/n/pw/cli.js", "test", "-c", "y"] }) === "playwright");
t("playwright install is not a run", det({ argv: ["node", "/n/pw/cli.js", "install"] }) === null);
t("playwright --version is not a run", det({ argv: ["node", "/n/pw/cli.js", "--version"] }) === null);
t("playwright with no args is not a run", det({ argv: ["node", "/n/pw/cli.js"] }) === null);
t("vitest --version is not a run", det({ argv: ["node", "/n/vitest/vitest.mjs", "--version"] }) === null);
t("vitest -h is not a run", det({ argv: ["node", "/n/vitest/vitest.mjs", "-h"] }) === null);
t("non-runner package", det({ argv: ["node", "/n/other/bin.js", "build"] }) === null);
t("IPC child (worker) is not gated", det({ argv: ["node", "/n/vitest/dist/workers/forks.js"], hasIpc: true }) === null);
t("IPC on the package's own bin is gated", det({ hasIpc: true }) === "vitest");
t("IPC on a string bin is gated", det({ argv: ["node", "/n/str/cli.js", "run"], hasIpc: true }) === "vitest");
t("IPC on the playwright bin is gated", det({ argv: ["node", "/n/pw/cli.js", "test"], hasIpc: true }) === "playwright");
t("IPC on the next bin is gated", det({ argv: ["node", "/n/next/dist/bin/next", "build"], hasIpc: true }) === "next");
t("detect next build", det({ argv: ["node", "/n/next/dist/bin/next", "build"] }) === "next");
for (const args of [[], ["dev"], ["start"], ["dev", "build"], ["--version"], ["lint"]]) {
  t(`next ${args.join(" ")} is not a build`, det({ argv: ["node", "/n/next/dist/bin/next", ...args] }) === null);
}
t("worker thread is not gated", det({ isMainThread: false }) === null);
t("argv[1] missing", det({ argv: ["node"] }) === null);
t("argv[1] empty", det({ argv: ["node", ""] }) === null);
t("argv[1] is -", det({ argv: ["node", "-", "x"] }) === null);
for (const ea of [["-e", "x"], ["--print"], ["--eval=x"], ["-p"], ["-i"]]) {
  t(`execArgv ${ea.join(" ")} is eval mode, argv[1] is a user argument`, det({ execArgv: ea }) === null);
}
t("realpath throwing returns null", det({ realpath: () => { throw new Error("ENOENT"); } }) === null);
t("package.json parse error returns null", det({ readPkg: () => { throw new SyntaxError("x"); } }) === null);
t("no package.json up to the root returns null", det({ readPkg: () => null }) === null);

// readConfig / readHostConfig
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lg-unit-"));
const proj = path.join(tmp, "p", "sub");
fs.mkdirSync(path.join(tmp, "p", ".ai-setup"), { recursive: true });
fs.mkdirSync(proj, { recursive: true });
const cfgFile = path.join(tmp, "p", ".ai-setup", "config.json");
const cfgOf = (o) => { fs.writeFileSync(cfgFile, typeof o === "string" ? o : JSON.stringify(o)); return core.readConfig(proj); };
let c = cfgOf({ maxLoadAvg: 7 });
t("config: maxLoadAvg found by walking up", c.maxLoadAvg === 7 && c.warnings.length === 0, c);
for (const bad of ["x", 0, -1]) {
  c = cfgOf({ maxLoadAvg: bad });
  t(`config: maxLoadAvg ${JSON.stringify(bad)} uses the default with a warning`, c.maxLoadAvg === null && c.warnings.length === 1, c);
}
c = cfgOf({ maxLoadAvg: null });
t("config: null maxLoadAvg is the default, no warning", c.maxLoadAvg === null && c.warnings.length === 0, c);
c = cfgOf({ loadGateExempt: ["scripts/ci\\.sh", "("] });
t("config: a bad regex is skipped with a warning", c.exempt.length === 1 && c.warnings.length === 1 && c.exempt[0].test("x scripts/ci.sh"), c);
t("config: loadGateExempt replaces the default", !c.exempt.some((r) => r.test("node scripts/pipeline.ts ci")));
t("config: no pipelineCommand leaves the messages as they were", c.pipeline === "pnpm pipeline", c);
t("config: pipelineCommand is read", cfgOf({ pipelineCommand: "make pipe" }).pipeline === "make pipe");
t("config: a pipelineCommand that is no text is ignored", cfgOf({ pipelineCommand: 3 }).pipeline === "pnpm pipeline");
c = cfgOf("{not json");
t("config: invalid JSON gives defaults and a warning", c.maxLoadAvg === null && c.exempt.length === 1 && c.warnings.length === 1, c);
c = core.readConfig(path.join(tmp, "nowhere"));
t("config: none found applies both defaults", c.maxLoadAvg === null && c.exempt.length === 1 && c.warnings.length === 0, c);

const st = path.join(tmp, "state");
fs.mkdirSync(st);
let h = core.readHostConfig(st);
t("host: empty state dir", h.disabled === false && h.maxLoadAvg === null && h.warnings.length === 0, h);
fs.writeFileSync(path.join(st, "config.json"), '{"maxLoadAvg": 3}');
t("host: override read", core.readHostConfig(st).maxLoadAvg === 3);
fs.writeFileSync(path.join(st, "config.json"), '{"maxLoadAvg": -3}');
h = core.readHostConfig(st);
t("host: invalid override ignored with a warning", h.maxLoadAvg === null && h.warnings.length === 1, h);
fs.writeFileSync(path.join(st, "disabled"), "");
t("host: disabled file", core.readHostConfig(st).disabled === true);

// gate: the pure flow
const gio = (o) => ({
  ...base, cwd: "/w", ppid: 9, isFile: () => true, stateDir: "/s", loadavg: () => [25, 0, 0], cores: () => 10,
  table: () => new Map([[9, { ppid: 1, command: "/bin/zsh -c vitest run" }]]), readHost: () => ({ disabled: false, maxLoadAvg: null, warnings: [] }),
  readConfig: () => ({ maxLoadAvg: null, exempt: re, warnings: [] }), ...o,
});
m = core.gate(gio({ loadavg: () => [1e6, 0, 0], readConfig: () => ({ maxLoadAvg: null, exempt: [], warnings: [], pipeline: "make pipe" }) })).message;
t("the load refusal names the project's pipeline command", m.includes("`make pipe ci`") && !m.includes("pnpm pipeline"), m);
let g = core.gate(gio({}));
t("gate: over the threshold with no CI ancestor denies", g.action === "deny" && g.event.event === "deny" && g.event.runner === "vitest", g);
g = core.gate(gio({ argv: ["node", "/n/other/bin.js"] }));
t("gate: non-runner passes", g.action === "pass", g);
g = core.gate(gio({ loadavg: () => [20, 0, 0] }));
t("gate: at the threshold allows", g.action === "allow" && !g.warning, g);
g = core.gate(gio({ table: () => null }));
t("gate: an unreadable process table fails open with a warning", g.action === "allow" && /process table/.test(g.warning), g);
g = core.gate(gio({ table: () => new Map([[9, { ppid: 1, command: "node scripts/pipeline.ts ci" }]]) }));
t("gate: a CI ancestor is exempt", g.action === "allow", g);
g = core.gate(gio({ loadavg: () => [NaN, 0, 0] }));
t("gate: unreadable loadavg fails open with a warning", g.action === "allow" && /unreadable/.test(g.warning), g);
g = core.gate(gio({ readHost: () => ({ disabled: true, maxLoadAvg: null, warnings: [] }) }));
t("gate: host kill switch allows with a note", g.action === "allow" && /disabled by \/s\/disabled/.test(g.note), g);
g = core.gate(gio({ loadavg: () => [3, 0, 0], readHost: () => ({ disabled: false, maxLoadAvg: 2, warnings: [] }), readConfig: () => ({ maxLoadAvg: 1e9, exempt: re, warnings: [] }) }));
t("gate: the host override beats the project value", g.action === "deny" && g.message.includes("from host override"), g);
g = core.gate(gio({ readConfig: () => { throw new Error("boom"); } }));
t("gate: an error after detection allows with a warning", g.action === "allow" && /boom/.test(g.warning), g);

// The CI rule. Process rows are shaped like a real `ps -Ao pid=,ppid=,etime=,command=` of this pipeline.
const NODE = "/Users/x/.nvm/versions/node/v24/bin/node --require /p/tsx/preflight.cjs --import file:///p/tsx/loader.mjs";
const PNPM = "/Users/x/.cache/node/corepack/v1/pnpm/12.26.0/pnpm-native";
const procs = (...rows) => new Map(rows.map(([pid, ppid, etime, command]) => [pid, { ppid, etime, command }]));
const ciRows = (sub = "ci", stage = "test:e2e") => [
  [8300, 1, "12:31", "node /p/node_modules/tsx/dist/cli.mjs scripts/pipeline.ts " + sub],
  [8369, 8300, "12:31", `${NODE} scripts/pipeline.ts ${sub}`],
  [8400, 8369, "01:10", `${PNPM} run ${stage}`],
];
const mine = [[9, 1, "00:05", "/bin/zsh -c pnpm test"]];
const chainUnder = (cmd) => [[9, 8, "00:01", "/bin/sh -c vitest run"], [8, 7, "00:01", `${PNPM} run test:unit`], [7, 1, "00:02", `${NODE} ${cmd}`]];

// First: what must never happen. A CI, deploy, rollback or CD run is never refused by this rule.
const deploys = ["deploy", "deploy --env testing", "deploy --env=testing"];
for (const sub of ["ci", ...deploys, "rollback", "cd", "cd --once --only development"]) {
  for (const exempt of [re, [/\./], []]) {
    const g2 = core.gate(gio({ loadavg: () => [1, 0, 0], table: () => procs(...chainUnder(`scripts/pipeline.ts ${sub}`), ...ciRows()), readConfig: () => ({ maxLoadAvg: null, exempt, warnings: [] }) }));
    t(`never refused: under pipeline ${sub} while another CI runs (loadGateExempt ${exempt.length ? exempt[0] : "[]"})`, g2.action === "allow", g2);
  }
}
for (const [label, table] of [["unreadable table", () => null], ["ps throwing", () => { throw new Error("ps boom"); }], ["a malformed row", () => new Map([[9, { ppid: 1, command: "sh" }], [1, null]])]]) {
  const g2 = core.gate(gio({ loadavg: () => [1, 0, 0], table }));
  t(`never refused: ${label} allows with a warning`, g2.action === "allow" && /cannot read process table|internal error/.test(g2.warning || ""), g2);
}
// An ancestry with a gap is unknown, never "no pipeline above".
const gapped = (rows, missing, load) => core.gate(gio({ loadavg: () => [load, 0, 0], table: () => procs(...rows.filter(([pid]) => pid !== missing)) }));
const unknown = (g2) => g2.action === "allow" && g2.warning === "cannot read process table";
for (const sub of ["ci", "deploy --env testing", "deploy --env=testing", "rollback", "cd"]) {
  for (const [gap, missing] of [["the runner's parent row is missing", 9], ["a row further up is missing", 8]]) {
    for (const [other, rows] of [["another CI running", ciRows()], ["no other CI", []]]) {
      for (const load of [1, 25]) {
        const g2 = gapped([...chainUnder(`scripts/pipeline.ts ${sub}`), ...rows], missing, load);
        t(`never refused: pipeline ${sub}, ${gap}, ${other}, load ${load}`, unknown(g2), g2);
      }
    }
  }
}
const chainOf = (n) => new Map(Array.from({ length: n }, (_, i) => [i + 2, { ppid: i === n - 1 ? 1 : i + 3, command: "sh" }]));
t("exempt: a missing start row is unknown", core.isExempt(procs([5, 1, "0:01", "sh"]), 2, re) === null);
t("exempt: a gap before the root is unknown", core.isExempt(procs([2, 3, "0:01", "sh"]), 2, re) === null);
t("exempt: a pipeline found below a gap still counts", core.isExempt(procs([2, 3, "0:01", "node scripts/pipeline.ts ci"]), 2, re) === true);
t("exempt: a chain longer than the walk is unknown", core.isExempt(chainOf(70), 2, re) === null);
t("exempt: a complete long chain is a no", core.isExempt(chainOf(40), 2, re) === false);

const both = core.gate(gio({ table: () => null }));
t("unreadable table over the load limit warns once", (both.warning || "").match(/process table/g)?.length === 1, both);

// runningCi
m = core.gate(gio({ loadavg: () => [1, 0, 0], table: () => procs([9, 1, "0:01", "/bin/zsh -c vitest run"], ...ciRows()), readConfig: () => ({ maxLoadAvg: null, exempt: re, warnings: [], pipeline: "make pipe" }) })).message;
t("the refusal while a CI runs names it too", m.includes("queue make pipe ci") && !m.includes("pnpm pipeline"), m);
let ci = core.runningCi(procs(...ciRows()));
t("runningCi: a CI with a running stage", same(ci, { pid: 8369, up: "12:31", stage: "test:e2e", stageUp: "01:10" }), ci);
for (const sub of deploys) {
  ci = core.runningCi(procs(...ciRows(sub, "test:integration:deploy")));
  t(`runningCi: ${sub} running its own test stage counts`, ci?.stage === "test:integration:deploy", ci);
}
ci = core.runningCi(procs(...ciRows("ci --deploy-tests always")));
t("runningCi: ci with flags", ci?.pid === 8369, ci);
ci = core.runningCi(procs([5, 1, "1:00", "/Users/a b/bin/node scripts/pipeline.mjs ci"], [6, 5, "0:10", "node /x/pnpm.cjs run lint"]), ["/Users/a b/bin/node"]);
t("runningCi: a node path with a space and pnpm as a node script", ci?.stage === "lint", ci);
for (const [label, rows] of [
  ["a queued CI (git child only)", [ciRows()[1], [8401, 8369, "00:01", "git rev-parse HEAD"]]],
  ["the tsx parent of the CI node process alone", ciRows().slice(0, 2)],
  ["an orphaned stage", [[8400, 1, "01:10", `${PNPM} run test:e2e`]]],
  ["a stage under pipeline cd", ciRows("cd --once", "db:migrate")],
  ["a stage under pipeline preview", ciRows("preview", "build")],
  ["a shell that only mentions the CI path", [[5, 1, "1:00", "/bin/zsh -c node scripts/pipeline.ts ci"], [6, 5, "0:10", "pnpm run lint"]]],
  ["another script named ci", [[5, 1, "1:00", "node scripts/other.ts ci"], [6, 5, "0:10", "pnpm run lint"]]],
]) {
  t(`runningCi: null for ${label}`, core.runningCi(procs(...rows)) === null);
}

// gate with a CI running
let c2 = core.gate(gio({ loadavg: () => [1, 0, 0], table: () => procs(...mine, ...ciRows()) }));
t("gate: a heavy run beside a running CI is refused", c2.action === "deny" && c2.event.reason === "ci" && c2.event.runner === "vitest", c2);
t("gate: the refusal names pid, age, stage and the wait command",
  ["ai-load-gate: refused vitest run: a full CI is running", "pid 8369", "up 12:31", "now in test:e2e for 01:10", "not a test result", "ai-load-gate\" --wait", "vitest run --project unit <file>"].every((s) => (c2.message || "").includes(s)), c2.message);
// The shell's child is shaped like a CI stage, so the same run would be held if the shell counted as the pipeline.
c2 = core.gate(gio({ table: () => procs([9, 1, "0:01", "/bin/zsh -c echo scripts/pipeline.ts ci; npx vitest run"], [10, 9, "0:01", "pnpm run lint"]) }));
t("gate: a shell command that only mentions the pipeline is not exempt and holds nothing", c2.action === "deny" && c2.event.reason === "cores", c2);
c2 = core.gate(gio({ loadavg: () => [1, 0, 0], table: () => procs(...mine) }));
t("gate: the same run is allowed once the CI row is gone", c2.action === "allow" && !c2.warning, c2);
c2 = core.gate(gio({ argv: ["node", "/n/next/dist/bin/next", "build"], loadavg: () => [1, 0, 0], table: () => procs(...mine, ...ciRows()) }));
t("gate: next build beside a CI is refused", c2.action === "deny" && c2.event.runner === "next", c2);
c2 = core.gate(gio({ argv: ["node", "/n/next/dist/bin/next", "build"], table: () => procs(...mine) }));
t("gate: next build ignores the load limit", c2.action === "allow", c2);
const single = ["node", "/n/vitest/vitest.mjs", "run", "--project", "unit", "src/a.test.ts"];
c2 = core.gate(gio({ argv: single, table: () => procs(...mine, ...ciRows()) }));
t("gate: one unit file runs beside a CI, over the load limit too", c2.action === "allow", c2);
c2 = core.gate(gio({ argv: single, table: () => procs(...mine) }));
t("gate: one unit file over the load limit with no CI is refused", c2.action === "deny" && c2.event.reason === "cores", c2);
c2 = core.gate(gio({ loadavg: () => [1, 0, 0], table: () => procs(...mine, ...ciRows()), readHost: () => ({ disabled: true, maxLoadAvg: null, warnings: [] }) }));
t("gate: the kill switch turns the CI rule off", c2.action === "allow", c2);

// isSingleUnitFile
const files = new Set(["/w/src/a.test.ts", "/w/src/b.spec.tsx", "/w/s", "/w/src/c.test.ts"]);
const light = (line) => core.isSingleUnitFile(line.split(" "), "/w", (p) => files.has(p));
for (const ok of [
  "run --project unit src/a.test.ts", "run --project=unit src/b.spec.tsx", "run src/a.test.ts --project unit", "run --project unit /w/src/a.test.ts",
  "run --project unit src/a.test.ts --maxWorkers=2 --reporter verbose --testTimeout 9 -t name --bail 1", "run --project unit --testNamePattern=x src/a.test.ts",
]) t(`single unit file: ${ok}`, light(ok) === true);
for (const heavy of [
  "", "run", "run --project unit", "src/a.test.ts --project unit", "watch --project unit src/a.test.ts", "run src/a.test.ts",
  "run --project integration src/a.test.ts", "run --project unit --project integration src/a.test.ts", "run --project unit --project unit src/a.test.ts",
  "run --project unit src/a.test.ts src/c.test.ts", "run --project unit s", "run --project unit foo", "run --project unit src/nope.test.ts",
  "related --project unit src/a.test.ts", "run --project unit -- src/a.test.ts", "run --project unit src/a.test.ts --config x.ts",
  "run --project unit src/a.test.ts --coverage", "run --project unit src/a.test.ts --maxWorkers", "run --project unit src/a.test.ts --reporter --project=integration",
]) t(`heavy: ${heavy || "(watch)"}`, light(heavy) === false);

// waitClear with a fake clock: `polls` is the message of each check, the last one repeating.
async function wait(polls, { jump } = {}) {
  let clock = 0, n = 0;
  const lines = [];
  const code = await core.waitClear({
    check: () => ({ message: polls[Math.min(n++, polls.length - 1)], warnings: ["w1"] }),
    now: () => clock,
    sleep: async (ms) => { clock += jump && n === jump ? 3600000 : ms; },
    log: (l) => lines.push(l),
  });
  return { code, checks: n, clock, lines };
}
(async () => {
  let w = await wait([null]);
  t("wait: clear twice exits 0 after one 20 s poll", w.code === 0 && w.checks === 2 && w.clock === 20000, w);
  w = await wait(["held A", null, "held B", null, null]);
  t("wait: clear, held, clear, clear exits 0 only at the last", w.code === 0 && w.checks === 5, w);
  w = await wait(["held"]);
  t("wait: never clear exits 75 at the 9 min bound", w.code === 75 && w.clock === 540000, w);
  t("wait: the first line says since when and for what", /waiting since 1970-01-01T00:00:00.000Z: held$/.test(w.lines[0]), w.lines);
  t("wait: the last line is not a test result", /still held after 9 min: held\. Not a test result\./.test(w.lines.at(-1)), w.lines);
  t("wait: a warning is printed once", w.lines.filter((l) => l.includes("w1")).length === 1, w.lines);
  w = await wait(["held"], { jump: 1 });
  t("wait: after a 1 h clock jump, one more check and then 75", w.code === 75 && w.checks === 2, w);
  w = await wait([...Array(27).fill("held"), null]);
  t("wait: a single clear poll at the bound exits 75", w.code === 75 && w.checks === 28, w);

  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})();
