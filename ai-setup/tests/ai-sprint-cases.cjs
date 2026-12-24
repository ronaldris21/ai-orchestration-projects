// ai-sprint: arming, the signals that lower or trip, and the cap ai-assign gets. Temp repos and fake host numbers only.
"use strict";
const assert = require("node:assert/strict");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const BIN = path.join(__dirname, "..", "bin", "ai-sprint");
const STUB = path.join(__dirname, "sprint-host-stub.cjs");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ai-sprint-")));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

const MIN = 60_000, DAY = 86_400_000;
const NOW = Date.parse("2026-12-24T12:00:00Z");
const iso = (ms) => new Date(ms).toISOString();
const swapText = (used) => `total = 9000.00M  used = ${used}.00M  free = 1.00M  (encrypted)`;
let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}: ${String(e.message).replace(/\s+/g, " ").slice(0, 300)}`); }
}

/** A one-project repo with a fake origin/dev. Every path ai-sprint reads or writes is inside it. */
function project({ maxBuilders = 3, ready = 30, green = true, config = {} } = {}) {
  const root = fs.mkdtempSync(path.join(tmp, "repo-"));
  const p = { root, fake: {}, n: 0 };
  const git = (args, env = {}, input) => cp.execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.test", ...args],
    { encoding: "utf8", input, env: { PATH: process.env.PATH, HOME: tmp, ...env } }).trim();
  p.git = git;
  git(["init", "-q", "-b", "main"]);
  p.dir = path.join(root, ".ai-setup");
  p.stateFile = path.join(p.dir, ".state", "sprint.json");
  p.tickets = path.join(p.dir, "tickets");
  fs.mkdirSync(p.tickets, { recursive: true });
  p.setConfig = (c) => fs.writeFileSync(path.join(p.dir, "config.json"), JSON.stringify(c));
  p.setConfig({ maxBuilders, ...config });
  p.tree = (name) => {
    if (!name) return git(["mktree"], {}, "");
    const blob = git(["hash-object", "-w", "--stdin"], {}, name);
    return git(["mktree"], {}, `100644 blob ${blob}\tf\n`);
  };
  p.commit = (parents, { msg = `c${p.n++}`, at = NOW - DAY, tree = "" } = {}) =>
    git(["commit-tree", p.tree(tree), ...parents.flatMap((x) => ["-p", x]), "-m", msg], { GIT_COMMITTER_DATE: `@${Math.floor(at / 1000)} +0000` });
  p.dev = (sha) => { git(["update-ref", "refs/remotes/origin/dev", sha]); return sha; };
  p.tip = () => git(["rev-parse", "origin/dev"]);
  /** A merge into dev of a side branch holding the given commit messages; returns the new tip. */
  p.merge = (messages, { at = NOW - DAY } = {}) => {
    const base = p.tip();
    let side = base;
    const shas = messages.map((msg) => (side = p.commit([side], { msg, at })));
    return { tip: p.dev(p.commit([base, side], { msg: `merge ${p.n++}`, at })), shas };
  };
  p.record = (sha, ok, at = NOW - DAY, extra = {}) => {
    const dir = path.join(p.dir, "runs", "ci-sha");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${sha}.json`), JSON.stringify({ sha, endSha: sha, clean: true, ok, finishedAt: iso(at), ...extra }));
  };
  p.ticket = (id, fields = {}, log = []) => {
    const f = { status: "ready", touches: `src/${id}`, ...fields };
    const head = Object.entries(f).map(([k, v]) => `${k}: ${v}`).join("\n");
    fs.writeFileSync(path.join(p.tickets, `${id}-x.md`), `---\n${head}\n---\n\n## Log\n${log.join("\n")}\n`);
  };
  for (let i = 0; i < ready; i++) p.ticket(`R-${i}`);
  p.dev(p.commit([], { at: NOW - 2 * DAY }));
  if (green) p.record(p.tip(), true, NOW - 2 * DAY);
  p.state = () => JSON.parse(fs.readFileSync(p.stateFile, "utf8"));
  p.plant = (over = {}) => {
    const s = { builders: 8, normal: 3, armedAt: iso(NOW - 60 * MIN), until: iso(NOW + 5 * DAY), devSha: p.tip(), redSince: null, endedAt: null, tripped: null, ...over };
    fs.mkdirSync(path.dirname(p.stateFile), { recursive: true });
    fs.writeFileSync(p.stateFile, JSON.stringify(s));
    return s;
  };
  p.human = () => { const d = path.join(root, "human-required", "open"); return fs.existsSync(d) ? fs.readdirSync(d) : []; };
  p.fakeFile = path.join(root, "..", `${path.basename(root)}.fake.json`);
  p.notified = () => fs.existsSync(`${p.fakeFile}.notified`) ? fs.readFileSync(`${p.fakeFile}.notified`, "utf8").trim().split("\n") : [];
  p.run = (args, { at = NOW, env = {}, cwd = root } = {}) => {
    fs.writeFileSync(p.fakeFile, JSON.stringify({ now: at, ...p.fake }));
    const r = cp.spawnSync(process.execPath, ["--require", STUB, BIN, ...args], { cwd, encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: tmp, TZ: "UTC", SPRINT_FAKE: p.fakeFile, ...env } });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim(), all: `${r.stdout}${r.stderr}` };
  };
  return p;
}
const armed = (opts, over) => { const p = project(opts); p.plant(over); return p; };
const exits = (r, code, re) => { assert.equal(r.code, code, r.all); if (re) assert.match(r.all, re); return r; };
const on = (p, n = "8", until = "2026-12-31", o) => p.run(["on", n, "--until", until], o);

// on
t("on writes every field and notifies once with both caps", () => {
  const p = project();
  exits(on(p), 0);
  assert.deepEqual(p.state(), { builders: 8, normal: 3, armedAt: iso(NOW), until: "2026-12-31T23:59:59.999Z", devSha: p.tip(), redSince: null, endedAt: null, tripped: null });
  assert.equal(p.notified().length, 1);
  assert.match(p.notified()[0], /8.*normal 3/);
  exits(p.run(["check"]), 0);
});
const refusals = [
  ["swap at or above 25% of RAM", (p) => { p.fake.swap = swapText(4096); }, /swap used is 25%/],
  ["unreadable swap", (p) => { p.fake.swap = null; }, /swap/],
  ["an OS with no swap reading", (p) => { p.fake.platform = "win32"; }, /swap/],
  ["load at 2 x cores", (p) => { p.fake.load = 16; }, /1-min load/],
  ["a red dev tip", (p) => { p.record(p.tip(), false); }, /green CI record/],
  ["a dev tip with no record", (p) => { p.dev(p.commit([p.tip()])); }, /green CI record/],
  ["too few ready tickets", (p) => { p.ticket("R-0", { status: "in-progress" }); p.ticket("R-1", { status: "blocked" }); for (let i = 2; i < 8; i++) p.ticket(`R-${i}`, { status: "done" }); }, /ready tickets.*24/],
  ["an open sev-1", (p) => { p.ticket("B-1", { status: "in-progress", sev: "1" }); }, /sev-1.*B-1/],
];
for (const [name, break_, re] of refusals) {
  t(`on refuses ${name}, writing and notifying nothing`, () => {
    const p = project();
    break_(p);
    exits(on(p), 1, re);
    assert.equal(fs.existsSync(p.stateFile), false);
    assert.equal(p.notified().length, 0);
  });
}
t("on lists every reason at once", () => {
  const p = project();
  p.fake.load = 99;
  p.ticket("B-1", { sev: "1" });
  const r = exits(on(p), 1, /1-min load/);
  assert.match(r.all, /sev-1/);
});
t("on refuses a count at or below the normal cap, and bad arguments", () => {
  const p = project({ maxBuilders: 8 });
  exits(on(p, "8"), 1, /normal cap/);
  exits(p.run(["on", "9"]), 1, /usage/);
  exits(p.run(["on", "x", "--until", "2026-12-31"]), 1, /usage/);
  exits(p.run(["arm"]), 1, /usage/);
});
t("on wants a real --until, in the future and at most 14 days away", () => {
  for (const until of ["2026-12-23", "2027-01-08", "2027-02-30", "soon"]) exits(on(project(), "8", until), 1, /--until/);
  exits(on(project(), "8", "2027-01-07"), 0);
  exits(on(project(), "8", "2026-12-24"), 0);
});
t("an ignored sev-1 (blocked or done) does not refuse", () => {
  const p = project();
  p.ticket("B-1", { status: "blocked", sev: "1" });
  p.ticket("B-2", { status: "done", sev: "1" });
  exits(on(p), 0);
});
t("a dev tip with no record counts the second parent's when the trees are equal", () => {
  for (const [sideTree, code] of [["a", 0], ["b", 1]]) {
    const p = project();
    const side = p.commit([p.tip()], { tree: sideTree });
    p.record(side, true);
    p.dev(p.commit([p.tip(), side], { tree: "a" }));
    exits(on(p), code);
    p.record(p.tip(), false);
    exits(on(p), 1, /green CI record/);
  }
});
t("re-arming keeps the lower normal cap", () => {
  const p = armed({ maxBuilders: 6 }, { normal: 3 });
  exits(on(p, "8"), 0);
  assert.equal(p.state().normal, 3);
  p.setConfig({ maxBuilders: 2 });
  exits(on(p, "8"), 0);
  assert.equal(p.state().normal, 2);
});

// off, expiry, no state, unreadable state
t("no state: check exits 1, cap is maxBuilders, status says off", () => {
  const p = project({ maxBuilders: 4 });
  exits(p.run(["check"]), 1, /off/);
  assert.equal(exits(p.run(["cap", "R-0"]), 0).out, "4");
  assert.match(exits(p.run([]), 0).out, /^sprint mode off/);
});
t("off ends it, keeps the file and the stored cap", () => {
  const p = armed({ maxBuilders: 10 });
  exits(p.run(["off"]), 0);
  assert.equal(p.state().endedAt, iso(NOW));
  exits(p.run(["check"]), 1, /ended/);
  assert.equal(exits(p.run(["cap", "R-0"]), 0).out, "3");
});
t("expiry ends it", () => {
  const p = armed();
  exits(p.run(["check"], { at: NOW + 4 * DAY }), 0);
  exits(p.run(["check"], { at: NOW + 6 * DAY }), 1, /expired/);
  assert.match(p.run(["status"], { at: NOW + 6 * DAY }).out, /^sprint mode expired/);
});
t("an unreadable state file assigns nothing", () => {
  for (const text of ["nope", "{}", "[1]"]) {
    const p = armed();
    fs.writeFileSync(p.stateFile, text);
    exits(p.run(["check"]), 1, /cannot read/);
    exits(p.run(["cap", "R-0"]), 1, /cannot read/);
    assert.match(exits(p.run(["status"]), 0).out, /^sprint mode.*cannot read/);
  }
});

// the red clock
const red = (p, at) => { p.dev(p.commit([p.tip()])); p.record(p.tip(), false, at); };
t("red lowers the cap at once; a red rerun does not reset the clock; trips at 61 min", () => {
  const p = armed();
  red(p, NOW);
  exits(p.run(["check"]), 1, /dev red/);
  assert.equal(p.state().redSince, iso(NOW));
  p.record(p.tip(), false, NOW + 50 * MIN);
  exits(p.run(["check"], { at: NOW + 50 * MIN }), 1, /dev red/);
  assert.equal(p.state().tripped, null);
  exits(p.run(["check"], { at: NOW + 61 * MIN }), 1, /dev red/);
  assert.equal(p.state().tripped.signal, "dev-red");
  assert.equal(p.human().length, 1);
  assert.equal(p.notified().length, 1);
});
t("a newer red commit, or a merge with no record of its own, leaves the clock running", () => {
  const p = armed();
  red(p, NOW);
  p.run(["check"]);
  red(p, NOW + 30 * MIN);
  p.run(["check"], { at: NOW + 30 * MIN });
  assert.equal(p.state().redSince, iso(NOW));
  p.merge(["work"]);
  exits(p.run(["check"], { at: NOW + 61 * MIN }), 1);
  assert.equal(p.state().tripped.signal, "dev-red");
});
t("only a later green own record on a dev tip clears the clock", () => {
  const p = armed();
  red(p, NOW);
  p.run(["check"]);
  p.dev(p.commit([p.tip()]));
  p.record(p.tip(), true, NOW - 5 * MIN);
  exits(p.run(["check"], { at: NOW + 10 * MIN }), 1, /dev red/);
  p.record(p.tip(), true, NOW + 10 * MIN, { clean: false });
  exits(p.run(["check"], { at: NOW + 10 * MIN }), 1, /dev red/);
  p.record(p.tip(), true, NOW + 10 * MIN);
  exits(p.run(["check"], { at: NOW + 11 * MIN }), 0);
  assert.equal(p.state().redSince, null);
});
t("a dirty red record counts for nothing", () => {
  const p = armed();
  red(p, NOW);
  p.record(p.tip(), false, NOW, { clean: false });
  exits(p.run(["check"]), 0);
});
t("a trip stays after its cause clears, and a second check adds no file or notification", () => {
  const p = armed({}, { redSince: iso(NOW - 70 * MIN) });
  red(p, NOW - 70 * MIN);
  exits(p.run(["check"]), 1);
  const [name] = p.human();
  assert.match(name, /^20261224-1100-sprint-tripped\.md$/);
  p.record(p.tip(), true, NOW + MIN);
  exits(p.run(["check"], { at: NOW + 2 * MIN }), 1, /TRIPPED|dev red/);
  assert.equal(p.human().length, 1);
  assert.equal(p.notified().length, 1);
  assert.match(p.run(["status"], { at: NOW + 2 * MIN }).out, /^sprint mode TRIPPED/);
});

// revert
const revertOf = (sha) => `Revert "work"\n\nThis reverts commit ${sha}.`;
t("reverting a commit that landed since arming trips", () => {
  const p = armed();
  const { shas } = p.merge(["work"]);
  exits(p.run(["check"]), 0);
  p.merge([revertOf(shas[0])]);
  exits(p.run(["check"]), 1, /revert/);
  assert.equal(p.state().tripped.signal, "revert");
  assert.equal(p.human().length, 1);
});
t("a revert pushed straight to dev trips too", () => {
  const p = armed();
  const { shas } = p.merge(["work"]);
  p.dev(p.commit([p.tip()], { msg: revertOf(shas[0]) }));
  exits(p.run(["check"]), 1, /revert/);
});
t("a revert inside its own PR, or of work from before arming, does not trip", () => {
  const p = project();
  const old = p.merge(["old work"]).shas[0];
  p.plant();
  const first = p.merge(["work"]);
  const side = p.commit([first.tip], { msg: "try" });
  p.dev(p.commit([first.tip, p.commit([side], { msg: revertOf(side) })], { msg: "merge pr" }));
  p.merge([revertOf(old)]);
  exits(p.run(["check"]), 0);
});

// signals that lower the cap while they last
t("swap above 37.5% of RAM, or unreadable, lowers the cap and comes back", () => {
  const p = armed();
  p.fake.swap = swapText(5000);
  exits(p.run(["check"]), 0);
  for (const swap of [swapText(6200), null]) {
    p.fake.swap = swap;
    exits(p.run(["check"]), 1, /swap/);
    assert.equal(exits(p.run(["cap", "R-0"]), 0).out, "3");
    assert.equal(p.state().tripped, null);
  }
  delete p.fake.swap;
  exits(p.run(["check"]), 0);
});
t("on Linux swap is SwapTotal minus SwapFree", () => {
  const p = armed();
  p.fake.platform = "linux";
  p.fake.meminfo = "MemTotal: 16777216 kB\nSwapTotal:       8388608 kB\nSwapFree:        8000000 kB\n";
  exits(p.run(["check"]), 0);
  p.fake.meminfo = "SwapTotal:       8388608 kB\nSwapFree:        1000000 kB\n";
  exits(p.run(["check"]), 1, /swap/);
});
t("load is checked only when arming", () => {
  const p = armed();
  p.fake.load = 99;
  exits(p.run(["check"]), 0);
});
t("an open sev-1 lowers the cap until it closes", () => {
  const p = armed();
  p.ticket("B-1", { status: "in-review", sev: "1" });
  exits(p.run(["check"]), 1, /sev-1.*B-1/);
  p.ticket("B-1", { status: "done", sev: "1" });
  exits(p.run(["check"]), 0);
});
t("the dev URL more than 15 min behind dev lowers the cap", () => {
  const p = armed({ config: { devHealthUrl: "http://localhost:1/health" } });
  const served = p.tip();
  p.fake.health = served.slice(0, 12);
  exits(p.run(["check"]), 0);
  p.merge(["a"], { at: NOW - 10 * MIN });
  exits(p.run(["check"]), 0);
  p.merge(["b"], { at: NOW - MIN });
  exits(p.run(["check"], { at: NOW + 6 * MIN }), 1, /dev URL/);
  p.fake.health = p.tip().slice(0, 12);
  exits(p.run(["check"], { at: NOW + 6 * MIN }), 0);
});
t("no answer or an unknown SHA from the dev URL counts the tip's age", () => {
  const p = armed({ config: { devHealthUrl: "http://localhost:1/health" } });
  p.merge(["a"], { at: NOW - 5 * MIN });
  for (const health of [null, "unknown", "abcdef0123456"]) {
    p.fake.health = health;
    exits(p.run(["check"]), 0);
    exits(p.run(["check"], { at: NOW + 20 * MIN }), 1, /dev URL/);
  }
});
t("without devHealthUrl the check is off and status says so", () => {
  assert.match(armed().run(["status"]).out, /dev URL: off/);
});
t("a missing armed commit lowers the cap", () => {
  const p = armed({}, { devSha: "0".repeat(40) });
  exits(p.run(["check"]), 1, /origin\/dev/);
  assert.equal(exits(p.run(["cap", "R-0"]), 0).out, "3");
});
t("the first-review CHANGES share is shown and changes nothing", () => {
  const p = armed();
  for (let i = 0; i < 21; i++) {
    const verdict = i < 2 ? "APPROVED" : "CHANGES";
    p.ticket(`V-${i}`, { status: "done" }, [`- 2026-12-24 11:${String(10 + i)} · reviewer-v${i} · in-review. REVIEW ${verdict} @ abc.`,
      "- 2026-12-24 11:50 · reviewer · REVIEW CHANGES @ def."]);
  }
  p.ticket("V-old", { status: "done" }, ["- 2026-12-20 10:00 · reviewer · REVIEW CHANGES @ a.", "- 2026-12-24 11:59 · reviewer · REVIEW CHANGES @ b."]);
  exits(p.run(["check"]), 0);
  assert.match(p.run(["status"]).out, /first reviews.*19 of the last 20 ended in CHANGES/);
});

// status
t("status never writes and names both caps and the dates", () => {
  const p = armed();
  red(p, NOW - 90 * MIN);
  const before = fs.readFileSync(p.stateFile, "utf8");
  const [first] = exits(p.run(["status"]), 0).out.split("\n");
  assert.match(first, /^sprint mode TRIPPED: cap 3 \(sprint 8, normal 3\), armed 2026-12-24T11:00.*until 2026-12-29.*dev red/);
  assert.equal(fs.readFileSync(p.stateFile, "utf8"), before);
  assert.equal(p.human().length + p.notified().length, 0);
});

// cap
t("maxBuilders cannot raise the cap while the state file exists", () => {
  for (const over of [{ tripped: { at: iso(NOW), signal: "revert", detail: "x" } }, { until: iso(NOW - MIN) }, { endedAt: iso(NOW) }]) {
    const p = armed({ maxBuilders: 10 }, over);
    assert.equal(exits(p.run(["cap", "R-0"]), 0).out, "3");
    p.setConfig({ maxBuilders: 2 });
    assert.equal(p.run(["cap", "R-0"]).out, "2");
  }
  assert.equal(armed({ maxBuilders: 10 }).run(["cap", "R-0"]).out, "8");
});
t("this machine's .state/max-builders is the normal cap, as in ai-assign", () => {
  const machine = (p, text) => { fs.mkdirSync(path.join(p.dir, ".state"), { recursive: true }); fs.writeFileSync(path.join(p.dir, ".state", "max-builders"), text); };
  const off = armed({ maxBuilders: 10 }, { normal: 5, endedAt: iso(NOW) });
  machine(off, "2\n");
  assert.equal(exits(off.run(["cap", "R-0"]), 0).out, "2");
  machine(off, "9\n"); // never above the cap stored at arming
  assert.equal(exits(off.run(["cap", "R-0"]), 0).out, "5");
  const p = project({ maxBuilders: 3 });
  machine(p, "6\n");
  exits(on(p, "6"), 1, /not above the normal cap 6/);
  exits(on(p, "8"), 0);
  assert.equal(p.state().normal, 6);
  const bad = project();
  machine(bad, "abc\n");
  exits(on(bad), 1);
  assert.ok(!fs.existsSync(bad.stateFile));
});
t("touches: paths separated by spaces are read, as ai-assign reads them", () => {
  const p = armed();
  p.ticket("W-1", { status: "in-progress", touches: "src/a src/b" });
  p.ticket("N-1", { touches: "src/b/x.ts" });
  exits(p.run(["cap", "N-1"]), 1, /overlaps W-1/);
});
t("touches: a leading ./ is not part of the path, as in ai-assign", () => {
  const p = armed();
  p.ticket("W-1", { status: "in-progress", touches: "src/b.ts" });
  p.ticket("N-1", { touches: "./src/b.ts" });
  exits(p.run(["cap", "N-1"]), 1, /overlaps W-1/);
});
t("the sprint cap refuses a ready ticket whose touches overlap one in progress", () => {
  const busy = "projects/demo/src/server/reports (new, big), src/app/(app)/reports, scripts/lib/*, docs/a.md, tests/e2e, package.json";
  const overlap = ["src/server/reports/x.ts", "src/server", "projects/demo/src/app/(app)/reports/summary", "scripts/lib/ci.ts"];
  const clear = ["src/server/reports-v2", "docs/a.md, tests/e2e/a.spec.ts, ai-setup/tests/x.sh, package.json, x/plugin.json, y.tsv", "src/other"];
  const p = armed();
  p.ticket("W-1", { status: "in-progress", touches: busy });
  for (const touches of overlap) {
    p.ticket("N-1", { touches });
    exits(p.run(["cap", "N-1"]), 1, /overlaps W-1/);
  }
  for (const touches of clear) {
    p.ticket("N-1", { touches });
    assert.equal(exits(p.run(["cap", "N-1"]), 0).out, "8");
  }
  p.ticket("N-1", { touches: "" });
  exits(p.run(["cap", "N-1"]), 1, /empty touches/);
});
t("the sprint cap refuses new tickets while unapproved reviews exceed 2 x ceil(builders / 3)", () => {
  const p = armed();
  const changes = "- 2026-12-24 11:00 · reviewer · REVIEW CHANGES @ a.";
  const approved = "- 2026-12-24 11:30 · reviewer · REVIEW APPROVED @ b.";
  for (let i = 0; i < 6; i++) p.ticket(`Q-${i}`, { status: "in-review" }, i % 2 ? [changes] : []);
  p.ticket("Q-ok", { status: "in-review" }, [changes, approved]);
  exits(p.run(["cap", "R-0"]), 0);
  p.ticket("Q-6", { status: "in-review" }, [approved, changes]);
  exits(p.run(["cap", "R-0"]), 1, /7 unreviewed/);
  p.ticket("C-1", { status: "changes-requested", touches: "" });
  assert.equal(exits(p.run(["cap", "C-1"]), 0).out, "8");
});
t("a verdict line is read in every form reviewers write it", () => {
  const forms = [
    "- 2026-12-24T11:30Z \u00b7 reviewer \u00b7 REVIEW APPROVED @ b.",
    "- 2026-12-24 11:30Z \u00b7 reviewer-q \u00b7 REVIEW APPROVED @ b.",
    "- 2026-12-24 11:30Z \u00b7 orchestrator (reviewer) \u00b7 REVIEW APPROVED PR #1 @ b.",
    "- 2026-12-24 11:30 UTC \u00b7 reviewer \u00b7 in-review. REVIEW APPROVED delta a..b.",
    "- 2026-12-24 reviewer \u00b7 REVIEW APPROVED @ b.",
  ];
  for (const approved of forms) {
    const p = armed();
    for (let i = 0; i < 7; i++) p.ticket(`Q-${i}`, { status: "in-review" }, ["- 2026-12-24 11:00 \u00b7 reviewer \u00b7 REVIEW CHANGES @ a.", approved]);
    assert.equal(exits(p.run(["cap", "R-0"]), 0).out, "8", approved);
  }
});
// touches: lines as real tickets write them, project folder renamed.
const LINES = {
  guard: "[ai-setup/bin/ai-guard, ai-setup/tests/ai-guard-cases.sh, ai-setup/hooks/hooks.json, ai-setup/.claude-plugin/plugin.json]",
  server: "[scripts/lib/e2e-server.test.ts, scripts/lib/e2e-server.ts]",
  hg: "[ai-setup/agents/client.md, ai-setup/rules, projects/demo/scripts/hg.ts, projects/demo/scripts/hg]",
  plain: "ai-setup/bin/ai-guard, ai-setup/hooks/hooks.json, ai-setup/tests/ai-guard-cases.sh",
  invite: "src/components/reports/summary-table.tsx, src/app/invite/[token]/page.tsx, src/components/ui, tests/unit",
};
t("touches: in brackets is the same list, first and last path included", () => {
  const pairs = [
    [LINES.guard, LINES.plain], [LINES.plain, LINES.guard], [LINES.guard, "ai-setup/bin/ai-guard"],
    [LINES.server, "scripts/lib/e2e-server.test.ts"], [LINES.server, "scripts/lib/e2e-server.ts"],
    [LINES.hg, "scripts/hg/settle.ts"], [LINES.hg, "[ai-setup/rules]"], [LINES.invite, "src/app/invite/[token]"],
  ];
  for (const [busy, mine] of pairs) {
    const p = armed();
    p.ticket("W-1", { status: "in-progress", touches: busy });
    p.ticket("N-1", { touches: mine });
    exits(p.run(["cap", "N-1"]), 1, /overlaps W-1/);
  }
});
t("an empty list, [] or [ ], is an empty touches: line", () => {
  for (const touches of ["[]", "[ ]", ""]) {
    const p = armed();
    p.ticket("N-1", { touches });
    exits(p.run(["cap", "N-1"]), 1, /empty touches/);
  }
});
t("an ID that names no ticket exactly is refused", () => {
  const p = armed();
  p.ticket("N-1");
  for (const id of ["N-9", "N-1-x", "N", "n-1"]) exits(p.run(["cap", id]), 1, /no ticket/);
  exits(p.run(["cap", "N-1"]), 0);
});
t("a state file without endedAt or tripped is damaged: the normal cap", () => {
  for (const key of ["endedAt", "tripped"]) {
    const p = armed({ maxBuilders: 10 });
    const state = p.state();
    delete state[key];
    fs.writeFileSync(p.stateFile, JSON.stringify(state));
    exits(p.run(["check"]), 1, /lacks endedAt or tripped/);
    assert.equal(exits(p.run(["cap", "R-0"]), 0).out, "3");
    assert.match(p.run(["status"]).out, /^sprint mode damaged: cap 3 /);
    exits(on(p), 0);
    assert.equal(p.state().normal, 3);
  }
});
t("at the normal cap no sprint refusal applies", () => {
  const p = armed({}, { endedAt: iso(NOW) });
  p.ticket("N-1", { touches: "" });
  assert.equal(exits(p.run(["cap", "N-1"]), 0).out, "3");
});

// no environment override
t("AI_SETUP_* and GIT_* do not move the state, tickets or config", () => {
  const planted = armed();
  const p = armed({}, { endedAt: iso(NOW) });
  const env = { AI_SETUP_TICKETS: planted.tickets, AI_SETUP_PROJECT: "x", GIT_DIR: path.join(planted.root, ".git"),
    GIT_WORK_TREE: planted.root, GIT_COMMON_DIR: path.join(planted.root, ".git") };
  exits(planted.run(["check"]), 0);
  exits(p.run(["check"], { env }), 1, /ended/);
});
t("a worktree reads the main checkout's state", () => {
  const p = armed();
  p.git(["add", ".ai-setup/config.json"]);
  p.git(["commit", "-qm", "init"]);
  const wt = `${p.root}-wt`;
  p.git(["worktree", "add", "-q", "--detach", wt]);
  exits(p.run(["off"], { cwd: wt }), 0);
  assert.equal(p.state().endedAt, iso(NOW));
});

// the skill
t("the skill runs the command for the owner only, in under 60 lines", () => {
  const text = fs.readFileSync(path.join(__dirname, "..", "skills", "sprint", "SKILL.md"), "utf8");
  assert.match(text, /^disable-model-invocation: true$/m);
  assert.match(text, /^!`"\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/ai-sprint" \$ARGUMENTS`$/m);
  assert.ok(text.trimEnd().split("\n").length < 60);
});
process.exitCode = failed ? 1 : 0;
