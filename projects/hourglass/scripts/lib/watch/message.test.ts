import { describe, expect, it } from "vitest";
import { toMessage, passLine, readingLine, sentence, watchLine } from "./message";
import { emptyState } from "./store";
import type { News, TopicState, WatchState, Words } from "./types";

const MIN = 60_000;
const now = new Date("2027-01-01T12:00:00Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * MIN).toISOString();
const words: Words = { mails: (n) => `${n} mails failed`, disk: (n) => `${n}% free` };
const news = (o: Partial<News> = {}): News => ({ kind: "opened", topic: "production/email", severity: "bad", facts: [{ code: "mails", n: 3 }], since: ago(0), ...o });
const open = (o: Partial<TopicState> = {}): TopicState => ({
  open: true,
  severity: "bad",
  facts: [],
  firstSeenAt: ago(180),
  quietSince: null,
  openedAt: ago(180),
  toldAt: ago(180),
  toldSeverity: "bad",
  closedAt: null,
  tell: null,
  ...o,
});
const ALLOWED = /^[A-Za-z0-9.,:;()%/ -]*$/;

describe("sentence", () => {
  it.each<[Partial<News>, string]>([
    [{}, "production/email bad: 3 mails failed"],
    [{ kind: "worse" }, "production/email now bad: 3 mails failed"],
    [{ kind: "still", since: ago(245) }, "production/email still bad after 4h: 3 mails failed"],
    [{ kind: "clear", since: ago(20) }, "production/email is right again after 20m"],
    [{ kind: "clear", since: ago(3 * 24 * 60) }, "production/email is right again after 3d"],
    [{ facts: [{ code: "mails", n: 3 }, { code: "no_reading" }] }, "production/email bad: 3 mails failed, the check gave no answer"],
    [{ facts: [] }, "production/email bad: a fault with no name"],
  ])("%j", (item, text) => {
    expect(sentence(news(item), words, now)).toBe(text);
  });

  it.each(["jane_doe", "constructor", "toString", "__proto__"])("names no fault it has no words for: %s", (code) => {
    expect(sentence(news({ facts: [{ code }] }), words, now)).toBe("production/email bad: a fault with no name");
  });

  it("says a fault with no name when the words throw", () => {
    const broken: Words = { mails: () => { throw new Error("no"); } };
    expect(sentence(news(), broken, now)).toBe("production/email bad: a fault with no name");
  });
});

describe("toMessage", () => {
  it("counts in the title and lists in one body", () => {
    const message = toMessage([news(), news({ topic: "machine/disk", severity: "look", facts: [{ code: "disk", n: 9 }] }), news({ kind: "clear", topic: "production/app" })], { product: "Shop", words }, now);
    expect(message.title).toBe("Shop watch: 2 faults, 1 right again");
    expect(message.body).toBe("production/email bad: 3 mails failed; machine/disk look: 9% free; production/app is right again after 0m");
    expect(message.news).toHaveLength(3);
  });

  it("lets through only the allowed characters, whatever the words hold", () => {
    const hostile: Words = { x: () => 'jane@x.test\'s "bill" \\ `id` $(run)\n<b>_&|' };
    const message = toMessage([news({ topic: 'a"b/c\\d', facts: [{ code: "x" }] })], { product: 'A" & do shell script "', words: hostile }, now);
    for (const text of [message.title, message.body]) expect(text).toMatch(ALLOWED);
  });

  it("cuts the title and the body at 200 characters", () => {
    const many = Array.from({ length: 20 }, (_, i) => news({ topic: `production/topic-${i}` }));
    const message = toMessage(many, { product: "P".repeat(300), words }, now);
    expect(message.body).toHaveLength(200);
    expect(message.body.endsWith("...")).toBe(true);
    expect(message.title).toHaveLength(200);
  });
});

describe("printed lines", () => {
  it("prints a reading of each kind", () => {
    expect(readingLine({ topic: "a/b", verdict: "ok", canClose: true }, words)).toBe("a/b ok");
    expect(readingLine({ topic: "a/b", verdict: "not-there-yet" }, words)).toBe("a/b not there yet");
    expect(readingLine({ topic: "a/b", verdict: "masked", by: "machine/docker" }, words)).toBe("a/b not checked, behind machine/docker");
    expect(readingLine({ topic: "a/b", verdict: "fault", severity: "look", facts: [{ code: "mails", n: 1 }], atOnce: true }, words)).toBe("a/b fault look: 1 mails failed");
  });

  it("sums a pass up in one line", () => {
    const state: WatchState = { ...emptyState(), topics: { "production/email": open(), "machine/disk": open({ severity: "look", openedAt: ago(20), tell: "opened" }) } };
    const line = passLine(state, [
      { topic: "production/email", verdict: "ok", canClose: true },
      { topic: "a", verdict: "ok", canClose: true },
      { topic: "b", verdict: "not-there-yet" },
      { topic: "c", verdict: "masked", by: "machine/disk" },
    ], now);
    expect(line).toBe("watch: 2 open (production/email bad 3h, machine/disk look 20m), 1 ok, 1 not there yet, 1 not checked, 1 not delivered");
    expect(passLine(emptyState(), [{ topic: "a", verdict: "ok", canClose: true }], now)).toBe("watch: 0 open, 1 ok");
  });

  const passed = (minutes: number, topics: WatchState["topics"] = {}) => ({ ...emptyState(), lastPassAt: ago(minutes), topics });

  it.each<[string, Parameters<typeof watchLine>[0], string]>([
    ["no state", null, "watch: never ran"],
    ["a state with no pass", emptyState(), "watch: never ran"],
    ["a state that can't be read", "unreadable", "watch: STALE, the saved state cannot be read"],
    ["a recent pass", passed(3), "watch: 3 min ago, 0 open"],
    ["20 minutes", passed(20), "watch: 20 min ago, 0 open"],
    ["an overdue pass", passed(45, { a: open() }), "watch: STALE (last pass 45 min ago), 1 open"],
    ["a pass a little ahead of the clock", passed(-4), "watch: 0 min ago, 0 open"],
    ["a pass far ahead of the clock", passed(-6), "watch: STALE (last pass 0 min ago), 0 open"],
    ["news not handed over", passed(3, { a: open({ tell: "opened" }) }), "watch: 3 min ago, 1 open, 1 not delivered"],
  ])("watchLine for %s", (_name, state, line) => {
    expect(watchLine(state, now)).toBe(line);
  });
});
