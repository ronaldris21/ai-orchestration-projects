// One pass: lock, read the state, ask every probe, judge, save, tell. No database and no shared lock, so it still works
// when those are what is broken. Nothing an error says is printed: it may hold text from outside.
import { judge, markTold, mergeReadings } from "./judge";
import { toMessage, passLine, readingLine } from "./message";
import { emptyState, readState, saveState, takeLock } from "./store";
import type { News, Probe, Reading, WatchConfig, WatchState } from "./types";

const HOUR = 60 * 60_000;
/** A probe that has not answered by then is a fault. Each probe has its own, shorter limit. */
const PASS_LIMIT_MS = 60_000;
/** With a state that can't be saved, a message goes out only in the first minutes of each hour. */
const UNSAVED_SEND_MINUTES = 5;
const OWN_TOPIC = "machine/watch";

type Options = { dryRun: boolean; now?: () => Date; log: (line: string) => void };
type Exit = 0 | 1 | 75;

const exitOf = (state: WatchState): Exit => (Object.values(state.topics).some((t) => t.open) ? 1 : 0);

/** The watch's own topic: a state file that is there and can't be read. */
const ownProbe = (unreadable: boolean): Probe => ({
  topics: [OWN_TOPIC],
  read: async () => [
    unreadable
      ? { topic: OWN_TOPIC, verdict: "fault", severity: "look", facts: [{ code: "state_unreadable" }], atOnce: true }
      : { topic: OWN_TOPIC, verdict: "ok", canClose: true },
  ],
});

function windowStart(readAt: string | undefined, now: Date): Date {
  const lastHour = now.getTime() - HOUR;
  const from = readAt ? Math.min(lastHour, Date.parse(readAt)) : lastHour;
  return new Date(Math.max(from, now.getTime() - 24 * HOUR));
}

async function readAll(probes: Probe[], state: WatchState, now: Date) {
  const readAt = { ...state.readAt };
  const saw = new Set(state.seen);
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const over = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new Error("the pass is over"));
    }, PASS_LIMIT_MS);
  });
  const seen = new Set(state.seen);
  const results = await Promise.allSettled(
    probes.map(async (probe) => {
      const done: string[] = [];
      const found: string[] = [];
      const readings = await Promise.race([
        probe.read({
          now,
          signal: abort.signal,
          seen,
          windowStart: (source) => windowStart(state.readAt[source], now),
          saw: (key) => void found.push(key),
          readDone: (source) => void done.push(source),
        }),
        over,
      ]);
      for (const source of done) readAt[source] = now.toISOString();
      for (const key of found) saw.add(key);
      return readings;
    }),
  );
  clearTimeout(timer);
  return { results, readAt, seen: [...saw].sort() };
}

function save(dir: string, state: WatchState): boolean {
  try {
    saveState(dir, state);
    return true;
  } catch {
    return false;
  }
}

async function send(config: WatchConfig, news: News[], now: Date, log: Options["log"]): Promise<boolean> {
  try {
    await config.channel.send(toMessage(news, config, now));
    return true;
  } catch {
    log("watch: the message was not handed over; the next pass tries again");
    return false;
  }
}

/**
 * Nothing can be remembered, so a fault can't wait for a second pass and "told" can't be kept: once an hour, say so and
 * what is wrong now.
 */
async function unsaved(config: WatchConfig, opts: Options, before: WatchState, readings: Reading[], now: Date): Promise<Exit> {
  const urgent = judge(before, readings.map((r) => (r.verdict === "fault" ? { ...r, atOnce: true } : r)), now);
  if (now.getUTCMinutes() < UNSAVED_SEND_MINUTES) {
    const own: News = { kind: "opened", topic: OWN_TOPIC, severity: "look", facts: [{ code: "state_unsaved" }], since: now.toISOString() };
    await send(config, [own, ...urgent.news.filter((n) => n.topic !== OWN_TOPIC)], now, opts.log);
  }
  opts.log(`${passLine(urgent.state, readings, now)}, the state cannot be saved`);
  return 1;
}

async function pass(config: WatchConfig, opts: Options, now: Date): Promise<Exit> {
  const stored = readState(config.stateDir);
  const before = stored === null || stored === "unreadable" ? emptyState() : stored;
  const probes = [...config.probes, ownProbe(stored === "unreadable")];
  const { results, readAt, seen } = await readAll(probes, before, now);
  const readings = mergeReadings(probes, results);
  const judged = judge(before, readings, now);
  let state: WatchState = { ...judged.state, lastPassAt: now.toISOString(), readAt, seen };

  if (opts.dryRun) {
    for (const reading of readings) opts.log(readingLine(reading, config.words));
    if (judged.news.length > 0) {
      const { title, body } = toMessage(judged.news, config, now);
      opts.log(`watch: would send: ${title}: ${body}`);
    }
    // The line a real pass would end with when its message is taken.
    opts.log(passLine(markTold(state, judged.news, now), readings, now));
    return exitOf(state);
  }

  // Saved before sending: a pass that dies while it sends must not forget what it found.
  if (!save(config.stateDir, state)) return unsaved(config, opts, before, readings, now);
  if (judged.news.length > 0 && (await send(config, judged.news, now, opts.log))) {
    state = markTold(state, judged.news, now);
    if (!save(config.stateDir, state)) opts.log("watch: the state cannot be saved");
  }
  opts.log(passLine(state, readings, now));
  return exitOf(state);
}

/** 0 = all right, 1 = something is open, 75 = another pass is running. A dry run writes nothing and sends nothing. */
export async function runPass(config: WatchConfig, opts: Options): Promise<Exit> {
  const now = (opts.now ?? (() => new Date()))();
  const release = opts.dryRun ? () => {} : takeLock(config.stateDir, now);
  if (!release) {
    opts.log("watch: another pass is running");
    return 75;
  }
  try {
    return await pass(config, opts, now);
  } finally {
    release();
  }
}
