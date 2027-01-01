"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const RUNNERS = { vitest: "vitest", "@playwright/test": "playwright", playwright: "playwright", "playwright-core": "playwright", next: "next" };
const HEAVY_COMMAND = { playwright: "test", next: "build" };
const DEFAULT_EXEMPT = ["(^|[\\s/])scripts/pipeline\\.[cm]?[jt]s (ci|deploy|rollback|cd)(\\s|$)"];
const NODE_ARGV0 = /^(\S*\/)?node(js)?(\.exe)?(\s|$)/;
const EVAL_FLAGS = /^(-e|--eval|-p|--print|-i|--interactive)(=|$)/;
const EXIT_REFUSED = 75;
const VITEST_INFO_ARGS = new Set(["--version", "-v", "--help", "-h"]);
const UNIT_FILE_FLAGS = new Set(["--maxWorkers", "--reporter", "--testTimeout", "--testNamePattern", "-t", "--bail"]);
const PS = "/bin/ps";
const CI_RUN = /(^|[\s/])scripts\/pipeline\.[cm]?[jt]s (ci|deploy)(\s|$)/;
const CI_STAGE = /\srun (\S+)$/;
const UNKNOWN_ANCESTRY = "cannot read process table";
const WAIT_BOUND_MS = 540_000;
const WAIT_POLL_MS = 20_000;

function isBinEntry(file, pkgDir, bin, realpath) {
  return Object.values(typeof bin === "string" ? { bin } : bin || {}).some((target) => {
    try { return realpath(path.join(pkgDir, target)) === file; } catch { return false; }
  });
}

function detectRunner({ argv, execArgv, hasIpc, isMainThread, realpath, readPkg }) {
  try {
    const entry = argv && argv[1];
    if (!entry || entry === "-") return null;
    if ((execArgv || []).some((a) => EVAL_FLAGS.test(a))) return null;
    if (!isMainThread) return null;
    const file = realpath(entry);
    let dir = path.dirname(file);
    let pkg = null;
    for (let i = 0; i < 12; i++) {
      pkg = readPkg(path.join(dir, "package.json"));
      if (pkg) break;
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
    const name = pkg && pkg.name;
    if (typeof name !== "string" || !Object.prototype.hasOwnProperty.call(RUNNERS, name)) return null;
    if (hasIpc && !isBinEntry(file, dir, pkg.bin, realpath)) return null;
    const kind = RUNNERS[name];
    const args = argv.slice(2);
    if (kind === "vitest") return args.length > 0 && args.every((a) => VITEST_INFO_ARGS.has(a)) ? null : kind;
    return args.find((a) => !a.startsWith("-")) === HEAVY_COMMAND[kind] ? kind : null;
  } catch {
    return null;
  }
}

function isSingleUnitFile(args, cwd, isFile) {
  if (args[0] !== "run") return false;
  let unitProjects = 0;
  const files = [];
  for (let i = 1; i < args.length; i++) {
    if (!args[i].startsWith("-")) { files.push(args[i]); continue; }
    const eq = args[i].indexOf("=");
    const flag = eq < 0 ? args[i] : args[i].slice(0, eq);
    const value = eq < 0 ? args[++i] : args[i].slice(eq + 1);
    if (value === undefined || (eq < 0 && value.startsWith("-"))) return false;
    if (flag === "--project" && value === "unit") unitProjects++;
    else if (!UNIT_FILE_FLAGS.has(flag)) return false;
  }
  return unitProjects === 1 && files.length === 1
    && /\.(test|spec)\./.test(path.basename(files[0])) && isFile(path.resolve(cwd, files[0]));
}

function compile(sources, warnings) {
  const out = [];
  for (const s of sources) {
    try { out.push(new RegExp(s)); } catch { warnings.push(`loadGateExempt pattern ${JSON.stringify(s)} does not compile; skipped`); }
  }
  return out;
}

function positive(v) { return typeof v === "number" && Number.isFinite(v) && v > 0; }

function readConfig(cwd) {
  const warnings = [];
  let cfg = null;
  try {
    let dir = path.resolve(cwd);
    for (let i = 0; i < 64; i++) {
      const file = path.join(dir, ".ai-setup", "config.json");
      if (fs.existsSync(file)) {
        try { cfg = JSON.parse(fs.readFileSync(file, "utf8")); } catch { warnings.push(`${file} is not valid JSON; using defaults`); }
        break;
      }
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  } catch { cfg = null; }
  if (cfg === null || typeof cfg !== "object") cfg = {};
  let maxLoadAvg = null;
  if (cfg.maxLoadAvg !== undefined && cfg.maxLoadAvg !== null) {
    if (positive(cfg.maxLoadAvg)) maxLoadAvg = cfg.maxLoadAvg;
    else warnings.push(`maxLoadAvg ${JSON.stringify(cfg.maxLoadAvg)} is not a number > 0; using 2 x cores`);
  }
  let sources = DEFAULT_EXEMPT;
  if (cfg.loadGateExempt !== undefined && cfg.loadGateExempt !== null) {
    if (Array.isArray(cfg.loadGateExempt) && cfg.loadGateExempt.every((s) => typeof s === "string")) sources = cfg.loadGateExempt;
    else warnings.push("loadGateExempt is not an array of strings; using the default");
  }
  const pipeline = typeof cfg.pipelineCommand === "string" && cfg.pipelineCommand ? cfg.pipelineCommand : "pnpm pipeline";
  return { maxLoadAvg, exempt: compile(sources, warnings), warnings, pipeline };
}

function readHostConfig(stateDir) {
  const warnings = [];
  const disabled = fs.existsSync(path.join(stateDir, "disabled"));
  let maxLoadAvg = null;
  const file = path.join(stateDir, "config.json");
  let raw = null;
  try { raw = fs.readFileSync(file, "utf8"); } catch { raw = null; }
  if (raw !== null) {
    try {
      const v = JSON.parse(raw).maxLoadAvg;
      if (positive(v)) maxLoadAvg = v;
      else warnings.push(`${file}: maxLoadAvg is not a number > 0; ignored`);
    } catch { warnings.push(`${file} is not valid JSON; ignored`); }
  }
  return { disabled, maxLoadAvg, warnings };
}

function decide({ load, cores, maxLoadAvg }) {
  const bad = (n) => typeof n !== "number" || !Number.isFinite(n) || n <= 0;
  if (bad(load) || bad(cores)) return { verdict: "allow", threshold: null, warning: "loadavg unreadable" };
  const threshold = positive(maxLoadAvg) ? maxLoadAvg : 2 * cores;
  return { verdict: load > threshold ? "deny" : "allow", threshold };
}

function coreCount() {
  return typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
}

function resolveLimit(host, cfg) {
  if (host.maxLoadAvg !== null) return { maxLoadAvg: host.maxLoadAvg, source: "host" };
  if (cfg.maxLoadAvg !== null) return { maxLoadAvg: cfg.maxLoadAvg, source: "project" };
  return { maxLoadAvg: null, source: "cores" };
}

function processTable() {
  try {
    const out = require("node:child_process").execFileSync(PS, ["-ww", "-Ao", "pid=,ppid=,etime=,command="], {
      encoding: "utf8", timeout: 10000, maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"],
    });
    const table = new Map();
    for (const line of out.split("\n")) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
      if (m) table.set(Number(m[1]), { ppid: Number(m[2]), etime: m[3], command: m[4] });
    }
    return table.size > 0 ? table : null;
  } catch {
    return null;
  }
}

function isNode(command, nodePaths) {
  return NODE_ARGV0.test(command) || nodePaths.some((n) => command.startsWith(`${n} `));
}

function isExempt(table, startPid, patterns, nodePaths = []) {
  if (!table) return null;
  const seen = new Set();
  let pid = startPid;
  for (let hops = 0; hops < 64 && pid > 1 && !seen.has(pid); hops++) {
    seen.add(pid);
    const p = table.get(pid);
    if (!p) break;
    if (isNode(p.command, nodePaths) && patterns.some((re) => re.test(p.command))) return true;
    pid = p.ppid;
  }
  return pid > 1 ? null : false;
}

function runningCi(table, nodePaths = []) {
  for (const child of table.values()) {
    const stage = CI_STAGE.exec(child.command);
    const parent = stage && table.get(child.ppid);
    if (parent && isNode(parent.command, nodePaths) && CI_RUN.test(parent.command)) {
      return { pid: child.ppid, up: parent.etime, stage: stage[1], stageUp: child.etime };
    }
  }
  return null;
}

function noteUnknown(warnings) {
  if (!warnings.includes(UNKNOWN_ANCESTRY)) warnings.push(UNKNOWN_ANCESTRY);
}

function holdingCi(table, ppid, nodePaths, warnings) {
  const own = isExempt(table, ppid, compile(DEFAULT_EXEMPT, []), nodePaths);
  if (own === null) noteUnknown(warnings);
  return own === false ? runningCi(table, nodePaths) : null;
}

function ciMessage({ runner, ci, pipeline = "pnpm pipeline" }) {
  return `ai-load-gate: refused ${runner} run: a full CI is running (pid ${ci.pid}, up ${ci.up} including its queue time, `
    + `now in ${ci.stage} for ${ci.stageUp}). This is not a test result. `
    + 'Wait with "$AI_SETUP_ROOT/bin/ai-load-gate" --wait (Bash timeout 600000), then run it again. '
    + "Or run one unit file (vitest run --project unit <file>), or queue " + `${pipeline} ci.`;
}

function denyMessage({ runner, load, threshold, cores, source, stateDir, pipeline = "pnpm pipeline" }) {
  const why = source === "host" ? `from host override ${path.join(stateDir || "", "config.json")}`
    : source === "project" ? "from .ai-setup/config.json" : `2 x ${cores} cores`;
  return `ai-load-gate: refused ${runner} run: 1-min load ${load.toFixed(1)} > maxLoadAvg ${threshold} (${why}). `
    + "Heavy test runs outside the CI slot wait until the host is below the threshold. "
    + `Run the full suite through the slot with \`${pipeline} ci\` (it queues), `
    + `or do other work and retry once \`uptime\` shows load <= ${threshold}. Do not retry in a loop.`;
}

function loadCheck({ host, cfg, load, cores, stateDir, runner }) {
  const { maxLoadAvg, source } = resolveLimit(host, cfg);
  const d = decide({ load, cores, maxLoadAvg });
  const message = d.verdict === "deny" ? denyMessage({ runner, load, threshold: d.threshold, cores, source, stateDir, pipeline: cfg.pipeline }) : null;
  return { threshold: d.threshold, warning: d.warning, source, message };
}

function gate(io) {
  const runner = detectRunner(io);
  if (!runner) return { action: "pass" };
  try {
    const host = io.readHost(io.stateDir);
    const cfg = io.readConfig(io.cwd);
    const warnings = [...host.warnings, ...cfg.warnings];
    const join = () => (warnings.length ? warnings.join("; ") : undefined);
    if (host.disabled) {
      return { action: "allow", runner, warning: join(), note: `disabled by ${path.join(io.stateDir, "disabled")}` };
    }
    let table;
    const readTable = () => (table === undefined ? (table = io.table()) : table);
    const light = runner === "vitest" && isSingleUnitFile(io.argv.slice(2), io.cwd, io.isFile);
    const ci = light ? null : holdingCi(readTable(), io.ppid, io.nodePaths, warnings);
    if (ci) {
      return { action: "deny", message: ciMessage({ runner, ci, pipeline: cfg.pipeline }), event: { event: "deny", runner, cwd: io.cwd, reason: "ci" } };
    }
    if (runner === "next") return { action: "allow", runner, warning: join() };
    const load = io.loadavg()[0];
    const d = loadCheck({ host, cfg, load, cores: io.cores(), stateDir: io.stateDir, runner });
    if (d.warning) warnings.push(d.warning);
    const allow = () => ({ action: "allow", runner, load, threshold: d.threshold, warning: join() });
    if (!d.message) return allow();
    const own = isExempt(readTable(), io.ppid, cfg.exempt, io.nodePaths);
    if (own === null) noteUnknown(warnings);
    if (own !== false) return allow();
    if (light && runningCi(table, io.nodePaths)) return allow();
    return {
      action: "deny", message: d.message,
      event: { event: "deny", runner, load, threshold: d.threshold, cwd: io.cwd, reason: d.source },
    };
  } catch (e) {
    return { action: "allow", runner, warning: `internal error (${e && e.message}); allowing` };
  }
}

function hostState({ stateDir, cwd }) {
  const host = readHostConfig(stateDir);
  const cfg = readConfig(cwd);
  const warnings = [...host.warnings, ...cfg.warnings];
  if (host.disabled) return { message: null, warnings };
  const runner = "heavy test";
  const ci = holdingCi(processTable(), process.ppid, [process.execPath], warnings);
  if (ci) return { message: ciMessage({ runner, ci, pipeline: cfg.pipeline }), warnings };
  const d = loadCheck({ host, cfg, load: os.loadavg()[0], cores: coreCount(), stateDir, runner });
  if (d.warning) warnings.push(d.warning);
  return { message: d.message, warnings };
}

async function waitClear({ check, now, sleep, log, boundMs = WAIT_BOUND_MS, pollMs = WAIT_POLL_MS }) {
  const start = now();
  const warned = new Set();
  let clear = 0;
  let held = null;
  for (let round = 0; ; round++) {
    const { message, warnings } = check();
    if (round === 0) log(`ai-load-gate: waiting since ${new Date(start).toISOString()}: ${message || "host is clear, confirming"}`);
    for (const w of warnings) {
      if (!warned.has(w)) log(`ai-load-gate: warning: ${w}; allowing`);
      warned.add(w);
    }
    clear = message ? 0 : clear + 1;
    held = message || held;
    if (clear === 2) {
      log(`ai-load-gate: clear after ${Math.round((now() - start) / 1000)} s; run your command now.`);
      return 0;
    }
    if (now() - start >= boundMs) {
      log(`ai-load-gate: still held after ${Math.round(boundMs / 60000)} min: ${held || "clear for one poll only"}. `
        + "Not a test result. Run --wait again or do other work.");
      return EXIT_REFUSED;
    }
    await sleep(pollMs);
  }
}

function defaultStateDir() {
  const base = process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state");
  return path.join(base, "ai-setup", "load-gate");
}

function install(stateDir = defaultStateDir()) {
  const crypto = require("node:crypto");
  const files = ["core.cjs", "preload.cjs"];
  const bytes = files.map((f) => fs.readFileSync(path.join(__dirname, f)));
  const hash = crypto.createHash("sha256");
  for (const b of bytes) hash.update(b);
  const dir = path.join(stateDir, hash.digest("hex").slice(0, 12));
  const preload = path.join(dir, "preload.cjs");
  if (fs.existsSync(preload) && fs.existsSync(path.join(dir, "core.cjs"))) return preload;
  fs.mkdirSync(stateDir, { recursive: true });
  const tmp = `${dir}.tmp-${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp);
  files.forEach((f, i) => fs.writeFileSync(path.join(tmp, f), bytes[i]));
  try {
    fs.renameSync(tmp, dir);
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    if (!fs.existsSync(preload)) throw e;
  }
  return preload;
}

function logEvent(stateDir, event) {
  try {
    fs.appendFileSync(path.join(stateDir, "events.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`);
  } catch { /* the log is best effort */ }
}

function writeErr(text) {
  try { fs.writeSync(2, `${text}\n`); } catch { /* stderr may be closed */ }
}

function realIo(stateDir) {
  return {
    argv: process.argv,
    execArgv: process.execArgv,
    hasIpc: typeof process.send === "function",
    isMainThread: require("node:worker_threads").isMainThread,
    cwd: process.cwd(),
    ppid: process.ppid,
    nodePaths: [process.execPath],
    stateDir,
    loadavg: os.loadavg,
    cores: coreCount,
    table: processTable,
    realpath: fs.realpathSync,
    isFile: (file) => {
      try { return fs.statSync(file).isFile(); } catch { return false; }
    },
    readPkg: (file) => {
      let raw;
      try { raw = fs.readFileSync(file, "utf8"); } catch { return null; }
      return JSON.parse(raw);
    },
    readHost: readHostConfig,
    readConfig,
  };
}

function run(stateDir) {
  const res = gate(realIo(stateDir));
  if (res.action === "pass") return;
  if (res.action === "deny") {
    writeErr(res.message);
    logEvent(stateDir, res.event);
    process.exit(EXIT_REFUSED);
  }
  const base = { runner: res.runner, load: res.load, threshold: res.threshold, cwd: process.cwd() };
  if (res.warning) {
    writeErr(`ai-load-gate: warning: ${res.warning}; allowing`);
    logEvent(stateDir, { event: "fail-open", ...base, reason: res.warning });
  }
  if (res.note) {
    writeErr(`ai-load-gate: ${res.note}`);
    logEvent(stateDir, { event: "disabled", ...base, reason: res.note });
  }
}

module.exports = {
  RUNNERS, DEFAULT_EXEMPT, NODE_ARGV0, EVAL_FLAGS, EXIT_REFUSED, detectRunner, readConfig, readHostConfig,
  decide, isExempt, gate, denyMessage, install, run, defaultStateDir, isSingleUnitFile, runningCi, hostState, waitClear,
};
