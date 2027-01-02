import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runPass } from "./pass";
import { readState } from "./store";
import type { Message, Probe, ReadContext, Reading, WatchConfig } from "./types";

const MIN = 60_000;
const at = (minute: number) => new Date(Date.UTC(2027, 0, 1) + minute * MIN);
const TOPIC = "production/app";

let dir: string;
let sent: Message[];
let lines: string[];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "watch-pass-"));
  sent = [];
  lines = [];
});
afterEach(() => {
  vi.useRealTimers();
  chmodSync(dir, 0o700);
  rmSync(dir, { recursive: true, force: true });
});

const channel = { send: async (m: Message) => void sent.push(m) };
const config = (probes: Probe[], o: Partial<WatchConfig> = {}): WatchConfig => ({
  product: "Shop",
  probes,
  words: { down: () => "the app does not answer" },
  channel,
  stateDir: dir,
  ...o,
});
const probe = (read: (ctx: ReadContext) => Promise<Reading[]>): Probe => ({ topics: [TOPIC], read });

/** A stand-in for the app: up or stopped. */
function standIn() {
  const app = { up: true };
  const read = async (): Promise<Reading[]> => [
    app.up ? { topic: TOPIC, verdict: "ok", canClose: true } : { topic: TOPIC, verdict: "fault", severity: "bad", facts: [{ code: "down" }], atOnce: false },
  ];
  return { app, config: (o?: Partial<WatchConfig>) => config([probe(read)], o) };
}
const pass = (cfg: WatchConfig, minute: number, dryRun = false) => runPass(cfg, { dryRun, now: () => at(minute), log: (line) => lines.push(line) });
const topicState = () => {
  const state = readState(dir);
  return state && state !== "unreadable" ? state.topics[TOPIC] : undefined;
};

describe("runPass", () => {
  it("tells a stopped app once, in the second pass, and once when it is back", async () => {
    const { app, config: cfg } = standIn();
    expect(await pass(cfg(), 0)).toBe(0);
    app.up = false;
    expect(await pass(cfg(), 5)).toBe(0);
    expect(sent).toEqual([]);
    expect(await pass(cfg(), 10)).toBe(1);
    expect(sent.map((m) => m.body)).toEqual(["production/app bad: the app does not answer"]);
    expect(lines.at(-1)).toBe("watch: 1 open (production/app bad 0m), 1 ok");
    expect(await pass(cfg(), 15)).toBe(1);
    expect(sent).toHaveLength(1);
    app.up = true;
    await pass(cfg(), 20);
    expect(await pass(cfg(), 35)).toBe(0);
    expect(sent.map((m) => m.title)).toEqual(["Shop watch: 1 fault", "Shop watch: 1 right again"]);
    expect(lines.at(-1)).toBe("watch: 0 open, 2 ok");
  });

  it.each<[string, Probe["read"]]>([
    ["throws", () => { throw new Error("jane@x.test"); }],
    ["rejects", async () => Promise.reject(new Error("jane@x.test"))],
    ["answers nothing", async () => []],
  ])("opens the topic of a probe that %s, and prints nothing it said", async (_name, read) => {
    await pass(config([probe(read)]), 0);
    expect(await pass(config([probe(read)]), 5)).toBe(1);
    expect(sent.map((m) => m.body)).toEqual(["production/app look: the check gave no answer"]);
    expect(JSON.stringify([sent, lines, readFileSync(join(dir, "watch.json"), "utf8")])).not.toContain("jane");
  });

  it("ends a pass after 60 seconds: a probe that hangs is a fault, and is told to stop", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const hangs = probe((ctx) => {
      signal = ctx.signal;
      return new Promise(() => {});
    });
    for (const minute of [0, 5]) {
      const running = pass(config([hangs]), minute);
      await vi.advanceTimersByTimeAsync(60_000);
      await running;
    }
    expect(signal?.aborted).toBe(true);
    expect(topicState()).toMatchObject({ open: true, facts: [{ code: "no_reading" }] });
  });

  it("saves what it found before it sends it", async () => {
    const { app, config: cfg } = standIn();
    app.up = false;
    await pass(cfg(), 0);
    let onDisk: unknown;
    await pass(cfg({ channel: { send: async () => void (onDisk = topicState()) } }), 5);
    expect(onDisk).toMatchObject({ open: true, tell: "opened", toldAt: null });
    expect(topicState()).toMatchObject({ tell: null, toldAt: at(5).toISOString() });
  });

  it("tells in the next pass what the channel did not take", async () => {
    const { app, config: cfg } = standIn();
    app.up = false;
    const broken = { send: async () => Promise.reject(new Error("no script at /Users/x")) };
    await pass(cfg(), 0);
    expect(await pass(cfg({ channel: broken }), 5)).toBe(1);
    expect(lines.slice(-2)).toEqual([
      "watch: the message was not handed over; the next pass tries again",
      "watch: 1 open (production/app bad 0m), 1 ok, 1 not delivered",
    ]);
    await pass(cfg(), 10);
    await pass(cfg(), 15);
    expect(sent).toHaveLength(1);
  });

  it("sends one message when two passes run at once", async () => {
    const { app, config: cfg } = standIn();
    app.up = false;
    await pass(cfg(), 0);
    const results = await Promise.all([pass(cfg(), 5), pass(cfg(), 5)]);
    expect(results.sort()).toEqual([1, 75]);
    expect(sent).toHaveLength(1);
    expect(lines).toContain("watch: another pass is running");
    expect(existsSync(join(dir, "watch.lock"))).toBe(false);
  });

  // Root writes into a read-only folder, so the disk can't be made to refuse.
  it.skipIf(process.getuid?.() === 0)("with a state that can't be saved, sends once an hour what is wrong now", async () => {
    const { app, config: cfg } = standIn();
    await pass(cfg(), 0);
    app.up = false;
    chmodSync(dir, 0o500);
    for (let minute = 60; minute < 180; minute += 5) expect(await pass(cfg(), minute + 2)).toBe(1);
    expect(sent.map((m) => m.body)).toEqual(
      Array(2).fill("machine/watch look: the state of the watch cannot be saved; production/app bad: the app does not answer"),
    );
    expect(lines.at(-1)).toContain(", the state cannot be saved");
  });

  it("starts empty from a state it can't read, and says so", async () => {
    const { config: cfg } = standIn();
    writeFileSync(join(dir, "watch.json"), "{");
    expect(await pass(cfg(), 0)).toBe(1);
    expect(sent.map((m) => m.body)).toEqual(["machine/watch look: the saved state of the watch cannot be read"]);
    await pass(cfg(), 5);
    expect(await pass(cfg(), 20)).toBe(0);
    expect(sent).toHaveLength(2);
  });

  it("writes and sends nothing in a dry run, and prints all it read", async () => {
    const { app } = standIn();
    app.up = false;
    const stateDir = join(dir, "never");
    const cfg = config([probe(async () => [{ topic: TOPIC, verdict: "fault", severity: "bad", facts: [{ code: "down" }], atOnce: true }])], { stateDir });
    expect(await pass(cfg, 0, true)).toBe(1);
    expect(existsSync(stateDir)).toBe(false);
    expect(sent).toEqual([]);
    expect(lines).toEqual([
      "production/app fault bad: the app does not answer",
      "machine/watch ok",
      "watch: would send: Shop watch: 1 fault: production/app bad: the app does not answer",
      "watch: 1 open (production/app bad 0m), 1 ok",
    ]);
  });

  it("reads events from an hour back, or from the last good read, a day at most", async () => {
    const starts: number[] = [];
    let answer = true;
    const log = probe(async (ctx) => {
      starts.push((ctx.now.getTime() - ctx.windowStart("app-log").getTime()) / MIN);
      ctx.readDone("app-log");
      if (!answer) throw new Error("no");
      return [{ topic: TOPIC, verdict: "ok", canClose: true }];
    });
    await pass(config([log]), 0);
    await pass(config([log]), 5);
    answer = false;
    await pass(config([log]), 200);
    answer = true;
    await pass(config([log]), 300);
    await pass(config([log]), 5000);
    expect(starts).toEqual([60, 60, 195, 295, 24 * 60]);
  });

  it("remembers what a probe saw, once the probe has answered", async () => {
    const seen: string[][] = [];
    let answer = false;
    const reads = probe(async (ctx) => {
      seen.push([...ctx.seen]);
      ctx.saw("production/health.email");
      if (!answer) throw new Error("no");
      return [{ topic: TOPIC, verdict: "ok", canClose: true }];
    });
    await pass(config([reads]), 0);
    answer = true;
    await pass(config([reads]), 5);
    await pass(config([reads]), 10);
    expect(seen).toEqual([[], [], ["production/health.email"]]);
  });
});
