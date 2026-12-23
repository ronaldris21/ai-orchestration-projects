"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const RUNNERS = { vitest: "vitest", "@playwright/test": "playwright", playwright: "playwright", "playwright-core": "playwright" };
const DEFAULT_EXEMPT = ["(^|[\\s/])scripts/pipeline\\.[cm]?[jt]s (ci|deploy|rollback|cd)(\\s|$)"];
const NODE_ARGV0 = /^(\S*\/)?node(js)?(\.exe)?(\s|$)/;
const EVAL_FLAGS = /^(-e|--eval|-p|--print|-i|--interactive)(=|$)/;
const EXIT_REFUSED = 75;
const VITEST_INFO_ARGS = new Set(["--version", "-v", "--help", "-h"]);

function detectRunner({ argv, execArgv, hasIpc, isMainThread, realpath, readPkg }) {
  try {
    const entry = argv && argv[1];
    if (!entry || entry === "-") return null;
    if ((execArgv || []).some((a) => EVAL_FLAGS.test(a))) return null;
    if (hasIpc || !isMainThread) return null;
    let dir = path.dirname(realpath(entry));
    let name = null;
    for (let i = 0; i < 12; i++) {
      const pkg = readPkg(path.join(dir, "package.json"));
      if (pkg) { name = pkg.name; break; }
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
    if (typeof name !== "string" || !Object.prototype.hasOwnProperty.call(RUNNERS, name)) return null;
    const kind = RUNNERS[name];
    const args = argv.slice(2);
    if (kind === "vitest") return args.length > 0 && args.every((a) => VITEST_INFO_ARGS.has(a)) ? null : kind;
    return args.find((a) => !a.startsWith("-")) === "test" ? kind : null;
  } catch {
    return null;
  }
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
  return { maxLoadAvg, exempt: compile(sources, warnings), warnings };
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
    const out = require("node:child_process").execFileSync("ps", ["-ww", "-Ao", "pid=,ppid=,command="], {
      encoding: "utf8", timeout: 10000, maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"],
    });
    const table = new Map();
    for (const line of out.split("\n")) {
      const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      if (m) table.set(Number(m[1]), { ppid: Number(m[2]), command: m[3] });
    }
    return table.size > 0 ? table : null;
  } catch {
    return null;
  }
}

function isExempt(table, startPid, patterns, nodePaths = []) {
  if (!table) return null;
  const seen = new Set();
  let pid = startPid;
  for (let hops = 0; hops < 64 && pid > 1 && !seen.has(pid); hops++) {
    seen.add(pid);
    const p = table.get(pid);
    if (!p) break;
    const isNode = NODE_ARGV0.test(p.command) || nodePaths.some((n) => p.command.startsWith(`${n} `));
    if (isNode && patterns.some((re) => re.test(p.command))) return true;
    pid = p.ppid;
  }
  return false;
}

function denyMessage({ runner, load, threshold, cores, source, stateDir }) {
  const why = source === "host" ? `from host override ${path.join(stateDir || "", "config.json")}`
    : source === "project" ? "from .ai-setup/config.json" : `2 x ${cores} cores`;
  return `ai-load-gate: refused ${runner} run: 1-min load ${load.toFixed(1)} > maxLoadAvg ${threshold} (${why}). `
    + "Heavy test runs outside the CI slot wait until the host is below the threshold. "
    + "Run the full suite through the slot with `pnpm pipeline ci` (it queues), "
    + `or do other work and retry once \`uptime\` shows load <= ${threshold}. Do not retry in a loop.`;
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
    const { maxLoadAvg, source } = resolveLimit(host, cfg);
    const load = io.loadavg()[0];
    const cores = io.cores();
    const d = decide({ load, cores, maxLoadAvg });
    if (d.warning) warnings.push(d.warning);
    if (d.verdict === "allow") return { action: "allow", runner, load, threshold: d.threshold, warning: join() };
    const exempt = isExempt(io.table(), io.ppid, cfg.exempt, io.nodePaths);
    if (exempt === true) return { action: "allow", runner, load, threshold: d.threshold, warning: join() };
    if (exempt === null) {
      warnings.push("cannot read process table; allowing");
      return { action: "allow", runner, load, threshold: d.threshold, warning: join() };
    }
    const message = denyMessage({ runner, load, threshold: d.threshold, cores, source, stateDir: io.stateDir });
    return {
      action: "deny", message,
      event: { event: "deny", runner, load, threshold: d.threshold, cwd: io.cwd, reason: source },
    };
  } catch (e) {
    return { action: "allow", runner, warning: `internal error (${e && e.message}); allowing` };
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
  decide, coreCount, resolveLimit, processTable, isExempt, gate, denyMessage, install, run, defaultStateDir,
};
