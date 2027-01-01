// A small pipeline for a project that has none: `ci` and `status`. Run it with `pipelineCommand` from
// .ai-setup/config.json. Plain Node, no dependencies. `ci` runs `ciStages` of that file, as committed in HEAD, in order:
//   { "name": "test", "run": "<shell command>" }   run by bash -eo pipefail in the project folder
// It stops at the first failure and writes the record that the merge gates read (ai-ci-record), in the main checkout:
// <project>/.ai-setup/runs/ci-sha/<HEAD>.json. ok is true only when every stage ran and passed, the tree was clean at
// the start and at the end (untracked files count) and HEAD did not move.
// ciStages and this file decide what a green record means. Change them only in a ticket of their own, with a reviewed
// plan (they are in riskPaths), never to get another ticket green.
// Exit: 0 green; 1 not green, or not set up; 2 wrong use; 128 + n stopped by a signal.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const project = dirname(dirname(fileURLToPath(import.meta.url)));
// Set by a git hook, these would point git, here and in the stages, at another repository.
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete process.env[name];

const say = (text) => console.error(`pipeline: ${text}`);
const die = (text, code = 1) => { say(text); process.exit(code); };
const git = (...args) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 }).trim();

/** Every path that keeps the tree from being clean: git's own list, and files hidden by anything but a .gitignore. */
function unclean(root) {
  const changed = git("-C", root, "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none");
  const hidden = git("-C", root, "ls-files", "--others", "--exclude-per-directory=.gitignore");
  return [...new Set([...changed.split("\n").map((line) => line.trim().replace(/^\S+\s+/, "")), ...hidden.split("\n")])].filter(Boolean);
}

/** The stages committed in `sha`. Anything that is not exactly a list of named commands is an error, not a stage less. */
function readStages(sha) {
  const file = ".ai-setup/config.json";
  let stages;
  try { stages = JSON.parse(git("show", `${sha}:./${file}`)).ciStages; } catch { die(`cannot read ${file} as committed in ${sha.slice(0, 12)}: commit it, as valid JSON.`); }
  if (!Array.isArray(stages) || stages.length === 0) die(`no stages: write at least one into ciStages in ${file} and commit it.`);
  const text = (v) => typeof v === "string" && v.trim() !== "";
  for (const s of stages) {
    if (!text(s?.name) || !text(s.run) || Object.keys(s).length !== 2) die(`this is not a stage, it needs "name" and "run" and nothing else: ${JSON.stringify(s)}`);
  }
  if (new Set(stages.map((s) => s.name)).size !== stages.length) die("two stages have the same name.");
  return stages;
}

const recordFile = (sha) => join(dirname(git("rev-parse", "--path-format=absolute", "--git-common-dir")), git("rev-parse", "--show-prefix"), ".ai-setup/runs/ci-sha", `${sha}.json`);
const readOr = (file, other) => { try { return readFileSync(file, "utf8"); } catch { return other; } };
function write(file, record) {
  const text = `${JSON.stringify(record, null, 2)}\n`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.${process.pid}.tmp`, text);
  renameSync(`${file}.${process.pid}.tmp`, file);
  return text;
}

let child, stopped;
function onSignal(signal) {
  stopped ??= signal;
  const kill = (how) => { try { process.kill(-child.pid, how); } catch { /* it has ended */ } };
  if (!child) return;
  kill("SIGTERM");
  setTimeout(kill, 5000, "SIGKILL").unref();
}
/** Runs one stage in a process group of its own, so that a signal to the pipeline ends all of it. */
const runStage = (command) => new Promise((resolve) => {
  child = spawn("bash", ["-eo", "pipefail", "-c", command], { cwd: project, stdio: ["ignore", "inherit", "inherit"], detached: true });
  child.on("error", (e) => { say(e.message); resolve(false); });
  child.on("exit", (code) => resolve(code === 0)); // killed by a signal: code is null
});
const stopIfSignalled = () => { if (stopped) die(`stopped by ${stopped}: this commit has no result.`, 128 + constants.signals[stopped]); };

async function ci(sha) {
  const startedAt = new Date().toISOString();
  const root = git("rev-parse", "--show-toplevel");
  const branch = git("branch", "--show-current");
  const atStart = unclean(root);
  const file = recordFile(sha);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, onSignal);
  // First a record that counts for nothing. A run that is killed leaves this one, not the green one of an earlier run.
  const mine = write(file, { sha, endSha: "", branch, clean: false, ok: false, startedAt, finishedAt: startedAt, stages: [] });
  const planned = readStages(sha);
  const stages = [];
  for (const { name, run } of planned) {
    say(`${name}: ${run}`);
    const from = Date.now();
    const ok = await runStage(run);
    stopIfSignalled();
    stages.push({ name, ok, seconds: Math.round((Date.now() - from) / 100) / 10 });
    if (!ok) break;
  }
  const endSha = git("rev-parse", "HEAD");
  const dirty = [...new Set([...atStart, ...unclean(root)])];
  const clean = dirty.length === 0;
  const newer = readOr(file, "") !== mine;
  const why = [
    ...stages.filter((s) => !s.ok).map((s) => `stage ${s.name} failed`),
    ...(clean ? [] : [`the tree is not clean: ${dirty.slice(0, 10).join(", ")}`]),
    ...(endSha === sha ? [] : [`HEAD moved to ${endSha.slice(0, 12)}`]),
    ...(newer ? ["another run of this commit was under way"] : []),
  ];
  const ok = why.length === 0 && stages.length === planned.length;
  await new Promise(setImmediate); // lets a signal that came during the git calls in
  stopIfSignalled();
  // Of two runs at once the later one decides, unless this one is red.
  if (!newer || stages.some((s) => !s.ok)) write(file, { sha, endSha, branch, clean, ok, startedAt, finishedAt: new Date().toISOString(), stages });
  if (!ok) die(`not green for ${sha.slice(0, 12)}: ${why.join("; ")}.`);
  say(`green for ${sha.slice(0, 12)}: ${file}`);
}

function status(sha) {
  const file = recordFile(sha);
  let r;
  try { r = JSON.parse(readOr(file, "null")); } catch { r = null; }
  const green = r?.ok === true && r.clean === true && r.sha === sha && r.endSha === sha;
  for (const s of r?.stages ?? []) console.log(`${s.ok ? "pass" : "FAIL"}  ${s.name} (${s.seconds} s)`);
  console.log(`${sha.slice(0, 12)} is ${green ? "green" : `not green: ${r ? `ok ${r.ok}, clean ${r.clean}, ${r.endSha ? `ended ${r.finishedAt}` : "not finished"}` : "no CI run is recorded"}`}`);
  process.exit(green ? 0 : 1);
}

const [command, ...rest] = process.argv.slice(2);
if (["preview", "deploy", "rollback"].includes(command)) {
  die(`${command} is not set up in this project: nothing was done. Write it for your product in scripts/pipeline.mjs.`);
}
if (!["ci", "status"].includes(command) || rest.length > 0) die("usage: ci | status (preview, deploy and rollback are not set up)", 2);
let head;
try { head = git("rev-parse", "--verify", "HEAD^{commit}"); } catch (e) { die(`no commit here to run on: ${String(e.stderr ?? e.message).trim()}`); }
try { await (command === "ci" ? ci(head) : status(head)); } catch (e) { die(String(e.stderr || e.message).trim()); }
