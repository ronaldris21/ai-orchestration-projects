// Every text the watch hands on or prints. A message is built only from the caller's sentences, the core's sentences,
// topic names and numbers, and then passes a short list of allowed characters. Pure.
import type { Message, News, Reading, WatchConfig, WatchState, Words } from "./types";

const CORE_WORDS: Words = {
  no_reading: () => "the check gave no answer",
  bad_mask: () => "not checked, and nothing says why",
  gone: () => "an answer that was there before is missing",
  state_unreadable: () => "the saved state of the watch cannot be read",
  state_unsaved: () => "the state of the watch cannot be saved",
};
const NAMELESS = "a fault with no name";
const LIMIT = 200;
const MINUTE = 60_000;
/** A last pass older than this, or further ahead of the clock than `AHEAD_MS`, is overdue. */
export const STALE_AFTER_MS = 20 * MINUTE;
const AHEAD_MS = 5 * MINUTE;

const safe = (text: string) =>
  text
    .replace(/[^A-Za-z0-9.,:;()%/ -]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
const cut = (text: string) => (text.length > LIMIT ? `${text.slice(0, LIMIT - 3)}...` : text);

function ageText(since: string, now: Date): string {
  const minutes = Math.floor(Math.max(0, now.getTime() - Date.parse(since)) / MINUTE);
  if (minutes < 60) return `${minutes}m`;
  return minutes < 48 * 60 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / (24 * 60))}d`;
}

function factsText(facts: News["facts"], words: Words): string {
  const one = ({ code, n }: News["facts"][number]) => {
    const say = Object.hasOwn(words, code) ? words[code] : Object.hasOwn(CORE_WORDS, code) ? CORE_WORDS[code] : undefined;
    try {
      return say ? String(say(n ?? 0)) : NAMELESS;
    } catch {
      return NAMELESS;
    }
  };
  return facts.map(one).join(", ") || NAMELESS;
}

/** One piece of news as one line: also what a complaint about it can say. */
export function sentence(news: News, words: Words, now: Date): string {
  const { kind, topic, severity, facts, since } = news;
  if (kind === "clear") return safe(`${topic} is right again after ${ageText(since, now)}`);
  const head = kind === "opened" ? severity : kind === "worse" ? `now ${severity}` : `still ${severity} after ${ageText(since, now)}`;
  return safe(`${topic} ${head}: ${factsText(facts, words)}`);
}

export function compose(news: readonly News[], config: Pick<WatchConfig, "product" | "words">, now: Date): Message {
  const right = news.filter((n) => n.kind === "clear").length;
  const faults = news.length - right;
  const counts = [faults > 0 ? `${faults} ${faults === 1 ? "fault" : "faults"}` : "", right > 0 ? `${right} right again` : ""];
  return {
    title: cut(safe(`${config.product} watch: ${counts.filter(Boolean).join(", ")}`)),
    body: cut(news.map((n) => sentence(n, config.words, now)).join("; ")),
    news: [...news],
  };
}

/** What `--dry-run` prints for a topic. */
export function readingLine(reading: Reading, words: Words): string {
  if (reading.verdict === "fault") return safe(`${reading.topic} fault ${reading.severity}: ${factsText(reading.facts, words)}`);
  if (reading.verdict === "masked") return safe(`${reading.topic} not checked, behind ${reading.by}`);
  return safe(`${reading.topic} ${reading.verdict === "ok" ? "ok" : "not there yet"}`);
}

const openTopics = (state: WatchState) => Object.entries(state.topics).filter(([, t]) => t.open);
const notDelivered = (state: WatchState) => Object.values(state.topics).filter((t) => t.tell !== null).length;

/** The one line a pass prints. */
export function passLine(state: WatchState, readings: readonly Reading[], now: Date): string {
  const open = openTopics(state).map(([topic, t]) => `${topic} ${t.severity} ${ageText(t.openedAt ?? now.toISOString(), now)}`);
  const settled = (topic: string) => !state.topics[topic]?.open && !state.topics[topic]?.firstSeenAt;
  const count = (verdict: Reading["verdict"]) => readings.filter((r) => r.verdict === verdict && settled(r.topic)).length;
  const parts = [
    `${open.length} open${open.length > 0 ? ` (${open.join(", ")})` : ""}`,
    `${count("ok")} ok`,
    ...(
      [
        [count("not-there-yet"), "not there yet"],
        [count("masked"), "not checked"],
        [Object.values(state.topics).filter((t) => !t.open && t.firstSeenAt !== null).length, "to be confirmed"],
        [notDelivered(state), "not delivered"],
      ] as const
    ).flatMap(([n, what]) => (n > 0 ? [`${n} ${what}`] : [])),
  ];
  return `watch: ${parts.join(", ")}`;
}

/** For `pipeline status`. */
export function watchLine(state: WatchState | "unreadable" | null, now: Date): string {
  if (state === "unreadable") return "watch: STALE, the saved state cannot be read";
  if (!state?.lastPassAt) return "watch: never ran";
  const passed = now.getTime() - Date.parse(state.lastPassAt);
  const ago = `${Math.floor(Math.max(0, passed) / MINUTE)} min ago`;
  const when = passed > STALE_AFTER_MS || passed < -AHEAD_MS ? `STALE (last pass ${ago})` : ago;
  const held = notDelivered(state);
  return `watch: ${when}, ${openTopics(state).length} open${held > 0 ? `, ${held} not delivered` : ""}`;
}
