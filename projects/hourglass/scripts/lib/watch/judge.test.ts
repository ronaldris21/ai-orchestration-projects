import { describe, expect, it } from "vitest";
import { judge, markTold, mergeReadings } from "./judge";
import { emptyState } from "./store";
import type { News, Probe, Reading, Severity, WatchState } from "./types";

const MIN = 60_000;
const at = (minute: number) => new Date(Date.UTC(2027, 0, 1) + minute * MIN);
const TOPIC = "production/app";

const fault = (topic = TOPIC, o: { severity?: Severity; atOnce?: boolean } = {}): Reading => ({
  topic,
  verdict: "fault",
  severity: o.severity ?? "bad",
  facts: [{ code: "down" }],
  atOnce: o.atOnce ?? false,
});
const ok = (topic = TOPIC, canClose = true): Reading => ({ topic, verdict: "ok", canClose });
const masked = (topic: string, by: string): Reading => ({ topic, verdict: "masked", by });
const absent = (topic = TOPIC): Reading => ({ topic, verdict: "not-there-yet" });

/** A watch that passes at the given minutes and hands everything over. */
function watch() {
  let state: WatchState = emptyState();
  const told: (News & { minute: number })[] = [];
  const pass = (minute: number, ...readings: Reading[]) => {
    const result = judge(state, readings, at(minute));
    state = markTold(result.state, result.news, at(minute));
    told.push(...result.news.map((n) => ({ ...n, minute })));
    return result.news.map((n) => `${n.kind} ${n.topic}`);
  };
  /** Every 5 minutes from `from` up to, not including, `to`. */
  const every = (from: number, to: number, readings: (i: number) => Reading[]) => {
    for (let minute = from, i = 0; minute < to; minute += 5, i++) pass(minute, ...readings(i));
  };
  return { pass, every, told, kinds: () => told.map((n) => n.kind), topic: (name = TOPIC) => state.topics[name] };
}

const probe = (topics: string[]): Probe => ({ topics, read: async () => [] });
const answered = (value: unknown): PromiseSettledResult<Reading[]> => ({ status: "fulfilled", value: value as Reading[] });
const threw: PromiseSettledResult<Reading[]> = { status: "rejected", reason: new Error("boom") };
const merge = (topics: string[], value: unknown) => mergeReadings([probe(topics)], [answered(value)]);

describe("mergeReadings: anything that is no clear answer is a fault", () => {
  it.each<[string, string[], PromiseSettledResult<Reading[]>]>([
    ["a probe that throws", [TOPIC], threw],
    ["a probe that returns nothing", [TOPIC], answered([])],
    ["an answer that is no list", [TOPIC], answered({ topic: TOPIC, verdict: "ok" })],
    ["a topic left out", [TOPIC], answered([ok("production/database")])],
    ["an unknown verdict", [TOPIC], answered([{ topic: TOPIC, verdict: "fine" }])],
    ["ok without canClose", [TOPIC], answered([{ topic: TOPIC, verdict: "ok" }])],
    ["a fault with another severity", [TOPIC], answered([{ ...fault(), severity: "worst" }])],
    ["a broken reading beside a good one", [TOPIC], answered([ok(), { topic: TOPIC, verdict: "ok", canClose: "yes" }])],
    ["a mask by a topic that is not watched", [TOPIC], answered([masked(TOPIC, "machine/docker")])],
    ["a mask by itself", [TOPIC], answered([masked(TOPIC, TOPIC)])],
  ])("%s", (_name, topics, result) => {
    const readings = mergeReadings([probe(topics)], [result]);
    expect(readings).toMatchObject([{ topic: TOPIC, verdict: "fault" }]);
    const w = watch();
    expect(w.pass(0, ...readings)).toEqual([]);
    expect(w.pass(5, ...readings)).toEqual([`opened ${TOPIC}`]);
  });

  it("takes a mask only when the topic it names is a fault in this pass", () => {
    const docker = "machine/docker";
    expect(merge([docker, TOPIC], [fault(docker), masked(TOPIC, docker)])[1]).toEqual(masked(TOPIC, docker));
    expect(merge([docker, TOPIC], [ok(docker), masked(TOPIC, docker)])[1]).toMatchObject({ verdict: "fault", facts: [{ code: "bad_mask" }] });
    const chain = merge([docker, TOPIC, "x"], [fault(docker), masked(TOPIC, docker), masked("x", TOPIC)]);
    expect(chain[2]).toMatchObject({ topic: "x", verdict: "fault" });
  });

  it("gives a fault priority over masked, and masked over ok, across probes", () => {
    const both = [probe(["database", "app"]), probe(["database"])];
    const app = fault("app");
    const first = [app, masked("database", "app")];
    expect(mergeReadings(both, [answered(first), answered([fault("database", { atOnce: true })])])[0]).toMatchObject({ verdict: "fault", atOnce: true });
    expect(mergeReadings(both, [answered(first), answered([ok("database")])])[0]).toEqual(masked("database", "app"));
    expect(mergeReadings(both, [answered([app, ok("database")]), threw])[0]).toMatchObject({ verdict: "fault" });
  });

  it("closes only when every ok can, and drops a topic nobody declared", () => {
    const two = [probe([TOPIC]), probe([TOPIC])];
    expect(mergeReadings(two, [answered([ok()]), answered([ok(TOPIC, false)])])).toEqual([ok(TOPIC, false)]);
    expect(merge([TOPIC], [ok(), ok("production/other")])).toEqual([ok()]);
  });

  it("keeps only a plain code and a finite number of a fact", () => {
    const facts = [{ code: "jane@example.com", n: 3 }, { code: "mails", n: "3 for jane" }, { code: "left", n: 2, text: "secret" }];
    expect(merge([TOPIC], [{ ...fault(), facts }])[0]).toMatchObject({ facts: [{ code: "unknown", n: 3 }, { code: "mails" }, { code: "left", n: 2 }] });
    expect(JSON.stringify(merge([TOPIC], [{ ...fault(), facts }]))).not.toMatch(/jane|secret/);
  });
});

describe("judge: no storms", () => {
  const DAY = 24 * 60;

  it("tells a steady bad fault once and then every 4 hours", () => {
    const w = watch();
    w.every(0, DAY, () => [fault()]);
    expect(w.kinds()).toEqual(["opened", "still", "still", "still", "still", "still"]);
    expect(w.told.map((n) => n.minute)).toEqual([5, 245, 485, 725, 965, 1205]);
  });

  it("tells a steady look fault once a day", () => {
    const w = watch();
    w.every(0, 2 * DAY, () => [fault(TOPIC, { severity: "look", atOnce: true })]);
    expect(w.told.map((n) => n.minute)).toEqual([0, DAY]);
  });

  it("tells a fault that shows at every other pass, then as reminders", () => {
    const w = watch();
    w.every(0, DAY, (i) => [i % 2 === 0 ? fault() : ok()]);
    expect(w.kinds()).toEqual(["opened", "still", "still", "still", "still", "still"]);
    expect(w.told.map((n) => n.minute)).toEqual([10, 250, 490, 730, 970, 1210]);
  });

  it("tells a look fault that flips at every pass at most twice a day", () => {
    const w = watch();
    w.every(0, DAY, (i) => [i % 2 === 0 ? fault(TOPIC, { severity: "look", atOnce: true }) : ok()]);
    expect(w.kinds()).toEqual(["opened"]);
  });

  it("says nothing about one short swap, and forgets it at the second quiet pass in a row", () => {
    const w = watch();
    w.pass(0, fault());
    w.pass(5, ok());
    expect(w.topic()).toMatchObject({ open: false });
    w.pass(10, ok());
    expect(w.topic()).toBeUndefined();
    w.pass(15, fault());
    w.pass(20, ok());
    w.pass(25, ok());
    expect(w.told).toEqual([]);
  });

  it("waits 2 minutes, not just a second pass", () => {
    const w = watch();
    expect(w.pass(0, fault())).toEqual([]);
    expect(w.pass(1, fault())).toEqual([]);
    expect(w.pass(2, fault())).toEqual([`opened ${TOPIC}`]);
  });

  it("opens at once what is marked so", () => {
    expect(watch().pass(0, fault(TOPIC, { atOnce: true }))).toEqual([`opened ${TOPIC}`]);
  });

  it("tells when a fault gets worse, once", () => {
    const w = watch();
    w.pass(0, fault(TOPIC, { severity: "look", atOnce: true }));
    expect(w.pass(5, fault())).toEqual([`worse ${TOPIC}`]);
    expect(w.pass(10, fault(TOPIC, { severity: "look" }))).toEqual([]);
    expect(w.pass(15, fault())).toEqual([]);
  });

  it("gives one message when docker is down, and holds what sits behind it", () => {
    const w = watch();
    const email = "production/email";
    const purge = "production/purge";
    w.pass(0, ok("machine/docker"), fault(email, { atOnce: true }), ok(purge));
    const down = [fault("machine/docker"), masked(email, "machine/docker"), masked(purge, "machine/docker")];
    w.every(5, 125, () => down);
    expect(w.told.map((n) => `${n.kind} ${n.topic}`)).toEqual([`opened ${email}`, "opened machine/docker"]);
    expect(w.topic(email)).toMatchObject({ open: true, quietSince: null });
    expect(w.topic(purge)).toBeUndefined();
  });
});

describe("judge: the all-clear", () => {
  const opened = () => {
    const w = watch();
    w.pass(0, fault(TOPIC, { atOnce: true }));
    return w;
  };

  it("comes after 15 quiet minutes, once", () => {
    const w = opened();
    expect(w.pass(5, ok())).toEqual([]);
    expect(w.pass(15, ok())).toEqual([]);
    expect(w.pass(20, ok())).toEqual([`clear ${TOPIC}`]);
    expect(w.pass(60, ok())).toEqual([]);
  });

  it("starts the 15 minutes again after a fault", () => {
    const w = opened();
    w.pass(5, ok());
    w.pass(10, fault());
    w.pass(15, ok());
    expect(w.pass(25, ok())).toEqual([]);
    expect(w.pass(30, ok())).toEqual([`clear ${TOPIC}`]);
  });

  it("never comes from a container younger than the window", () => {
    const w = opened();
    w.every(5, 65, () => [ok(TOPIC, false)]);
    expect(w.kinds()).toEqual(["opened"]);
    expect(w.pass(65, ok())).toEqual([`clear ${TOPIC}`]);
  });

  it("is not sent for a topic that was never handed over", () => {
    const first = judge(emptyState(), [fault(TOPIC, { atOnce: true })], at(0));
    const quiet = judge(first.state, [ok()], at(5));
    const closed = judge(quiet.state, [ok()], at(30));
    expect(closed.news).toEqual([]);
    expect(closed.state.topics[TOPIC]).toMatchObject({ open: false, tell: null });
  });

  it("takes 2 quiet hours for a topic that came back within 6 hours", () => {
    const w = opened();
    w.pass(5, ok());
    w.pass(20, ok());
    w.pass(60, fault(TOPIC, { atOnce: true }));
    w.pass(65, ok());
    expect(w.pass(180, ok())).toEqual([]);
    expect(w.pass(185, ok())).toEqual([`clear ${TOPIC}`]);
    expect(w.kinds()).toEqual(["opened", "clear", "opened", "clear"]);
  });

  it("takes 15 minutes again after 6 calm hours", () => {
    const w = opened();
    w.pass(5, ok());
    w.pass(20, ok());
    w.pass(20 + 6 * 60, fault(TOPIC, { atOnce: true }));
    w.pass(25 + 6 * 60, ok());
    expect(w.pass(40 + 6 * 60, ok())).toEqual([`clear ${TOPIC}`]);
  });
});

describe("judge: not there yet, checks that stopped, and what is not handed over", () => {
  it("is no fault when something is not there yet", () => {
    const w = watch();
    w.every(0, 60, () => [absent()]);
    w.pass(60, ok());
    w.every(65, 125, () => [absent()]);
    expect(w.told).toEqual([]);
  });

  it("is no all-clear for a fault that was read", () => {
    const w = watch();
    w.pass(0, fault(TOPIC, { atOnce: true }));
    w.every(5, 180, () => [absent()]);
    expect(w.kinds()).toEqual(["opened"]);
    expect(w.topic()).toMatchObject({ open: true, facts: [{ code: "down" }] });
  });

  it("closes what only a broken check had opened, once it says not there yet", () => {
    const w = watch();
    const broken = mergeReadings([probe([TOPIC])], [threw]);
    w.pass(0, ...broken);
    w.pass(5, ...broken);
    w.pass(10, absent());
    expect(w.pass(25, absent())).toEqual([`clear ${TOPIC}`]);
  });

  it("does not lower an open fault when its check stops answering", () => {
    const w = watch();
    w.pass(0, fault(TOPIC, { atOnce: true }));
    expect(w.pass(5, ...mergeReadings([probe([TOPIC])], [threw]))).toEqual([]);
    expect(w.topic()).toMatchObject({ severity: "bad", facts: [{ code: "no_reading" }] });
  });

  it("keeps news due until it is handed over", () => {
    const first = judge(emptyState(), [fault(TOPIC, { atOnce: true })], at(0));
    const second = judge(first.state, [fault()], at(5));
    expect(second.news.map((n) => n.kind)).toEqual(["opened"]);
    expect(judge(markTold(second.state, second.news, at(5)), [fault()], at(10)).news).toEqual([]);
  });

  it("says nothing new when a topic comes back before its all-clear went out", () => {
    let state = judge(emptyState(), [fault(TOPIC, { atOnce: true })], at(0)).state;
    state = markTold(state, [{ kind: "opened", topic: TOPIC, severity: "bad", facts: [], since: at(0).toISOString() }], at(0));
    state = judge(state, [ok()], at(5)).state;
    const closed = judge(state, [ok()], at(20));
    expect(closed.news.map((n) => n.kind)).toEqual(["clear"]);
    // Being confirmed again: the all-clear waits.
    const pending = judge(closed.state, [fault()], at(25));
    expect(pending.news).toEqual([]);
    const back = judge(pending.state, [fault()], at(30));
    expect(back.news).toEqual([]);
    expect(back.state.topics[TOPIC]).toMatchObject({ open: true, tell: null, openedAt: at(0).toISOString() });
  });

  it("forgets a topic that nothing declares, and one that closed long ago", () => {
    const w = watch();
    w.pass(0, fault(TOPIC, { atOnce: true }), fault("old/topic", { atOnce: true }));
    w.pass(5, ok());
    expect(w.topic("old/topic")).toBeUndefined();
    w.pass(20, ok());
    w.pass(21 + 6 * 60, ok());
    expect(w.topic()).toBeUndefined();
  });

  it("does not wait for the clock to catch up after it went back", () => {
    const w = watch();
    w.pass(600, fault());
    w.pass(0, fault());
    expect(w.pass(5, fault())).toEqual([`opened ${TOPIC}`]);
  });
});
