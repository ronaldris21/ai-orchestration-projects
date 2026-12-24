// Test-only preload (node --require): fake clock, host numbers, dev URL and owner notification for ai-sprint.
// SPRINT_FAKE names a JSON file; a key that is absent keeps the default below.
"use strict";
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const read = fs.readFileSync.bind(fs);
const file = process.env.SPRINT_FAKE;
const fake = {
  now: null, load: 1, cpus: 8, totalmem: 16 * 2 ** 30, platform: "darwin",
  swap: "total = 2048.00M  used = 100.00M  free = 1948.00M  (encrypted)", meminfo: null, health: null, realFetch: false,
  ...(file ? JSON.parse(read(file, "utf8")) : {}),
};

if (fake.now !== null) Date.now = () => fake.now;
os.loadavg = () => [fake.load, 0, 0];
os.cpus = () => Array(fake.cpus).fill({});
os.totalmem = () => fake.totalmem;
Object.defineProperty(process, "platform", { value: fake.platform });
if (!fake.realFetch) globalThis.fetch = async () => {
  if (fake.health === null) throw new Error("no answer");
  return { json: async () => ({ version: fake.health }) };
};

const exec = cp.execFileSync;
cp.execFileSync = (cmd, args, opts) => {
  if (cmd === "/usr/sbin/sysctl") {
    if (fake.swap === null) throw new Error("no sysctl");
    return fake.swap;
  }
  if (path.basename(cmd) === "ai-notify") {
    fs.appendFileSync(`${file}.notified`, `${args.join(" | ")}\n`);
    return "";
  }
  return exec(cmd, args, opts);
};
fs.readFileSync = (p, ...rest) => {
  if (p !== "/proc/meminfo") return read(p, ...rest);
  if (fake.meminfo === null) throw new Error("no meminfo");
  return fake.meminfo;
};
