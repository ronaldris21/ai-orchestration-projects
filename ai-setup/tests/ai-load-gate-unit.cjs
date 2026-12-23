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
t("exempt: a cyclic table ends", core.isExempt(new Map([[2, { ppid: 3, command: "a" }], [3, { ppid: 2, command: "b" }]]), 2, re) === false);

// detectRunner: silent and non-throwing
const pkgs = {
  "/n/vitest/package.json": { name: "vitest" }, "/n/pw/package.json": { name: "@playwright/test" },
  "/n/other/package.json": { name: "next" },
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
t("IPC child (worker) is not gated", det({ hasIpc: true }) === null);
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
  ...base, cwd: "/w", ppid: 9, stateDir: "/s", loadavg: () => [25, 0, 0], cores: () => 10,
  table: () => new Map(), readHost: () => ({ disabled: false, maxLoadAvg: null, warnings: [] }),
  readConfig: () => ({ maxLoadAvg: null, exempt: re, warnings: [] }), ...o,
});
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

fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
