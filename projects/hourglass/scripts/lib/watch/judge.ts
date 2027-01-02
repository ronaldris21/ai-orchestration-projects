// What changed since the last pass, and what a person has to be told. Pure: no clock, file or process.
import type { Fact, News, NewsKind, Probe, Reading, Severity, TopicState, WatchState } from "./types";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A fault that is not `atOnce` opens when a second pass, at least this much later, still sees it. */
const CONFIRM_MS = 2 * MINUTE;
const REMIND_MS: Record<Severity, number> = { bad: 4 * HOUR, look: 24 * HOUR };
const QUIET_MS = 15 * MINUTE;
/** The quiet time for a topic that came back soon after it closed, and what "soon" is. */
const LONG_QUIET_MS = 2 * HOUR;
const REOPEN_MS = 6 * HOUR;

/** Faults the core makes up when a check gave no usable answer. */
const UNREAD = ["no_reading", "bad_mask"] as const;
type Unread = (typeof UNREAD)[number];
type FaultReading = Extract<Reading, { verdict: "fault" }>;

const unread = (topic: string, code: Unread): FaultReading => ({ topic, verdict: "fault", severity: "look", facts: [{ code }], atOnce: false });
const isUnread = (facts: readonly Fact[]) => facts.length > 0 && facts.every((f) => (UNREAD as readonly string[]).includes(f.code));
export const isSeverity = (v: unknown): v is Severity => v === "look" || v === "bad";
const rank = (s: Severity | null) => (s === "bad" ? 2 : s === "look" ? 1 : 0);

function cleanFact(raw: unknown): Fact {
  const { code, n } = (raw ?? {}) as { code?: unknown; n?: unknown };
  const name = typeof code === "string" && /^[a-z][a-z0-9_]{0,39}$/.test(code) ? code : "unknown";
  return typeof n === "number" && Number.isFinite(n) ? { code: name, n } : { code: name };
}

/** A reading as a probe gave it, or a fault when its shape is wrong. */
function checked(raw: Record<string, unknown>, topic: string): Reading {
  const { verdict, canClose, severity, facts, atOnce, by } = raw;
  if (verdict === "ok" && typeof canClose === "boolean") return { topic, verdict, canClose };
  if (verdict === "fault" && isSeverity(severity) && Array.isArray(facts) && typeof atOnce === "boolean")
    return { topic, verdict, severity, facts: facts.map(cleanFact), atOnce };
  if (verdict === "masked" && typeof by === "string") return { topic, verdict, by };
  if (verdict === "not-there-yet") return { topic, verdict };
  return unread(topic, "no_reading");
}

/** One reading from several about one topic: a fault wins over masked, masked over ok. */
function combine(topic: string, all: Reading[]): Reading {
  const faults = all.filter((r) => r.verdict === "fault");
  if (faults.length > 0) {
    const facts = new Map(faults.flatMap((f) => f.facts).map((f) => [f.code, f]));
    const severity = faults.some((f) => f.severity === "bad") ? "bad" : "look";
    return { topic, verdict: "fault", severity, facts: [...facts.values()], atOnce: faults.some((f) => f.atOnce) };
  }
  const masked = all.find((r) => r.verdict === "masked");
  if (masked) return masked;
  const oks = all.filter((r) => r.verdict === "ok");
  if (oks.length > 0) return { topic, verdict: "ok", canClose: oks.every((r) => r.canClose) };
  return { topic, verdict: "not-there-yet" };
}

/** One reading for each topic that any probe declares. Anything that is no clear answer is a fault. */
export function mergeReadings(probes: readonly Probe[], results: readonly PromiseSettledResult<Reading[]>[]): Reading[] {
  const byTopic = new Map<string, Reading[]>();
  probes.forEach((probe, i) => {
    const result = results[i];
    const given: unknown[] = result?.status === "fulfilled" && Array.isArray(result.value) ? result.value : [];
    for (const topic of probe.topics) {
      const mine = given.filter((r): r is Record<string, unknown> => (r as Partial<Reading> | null | undefined)?.topic === topic);
      const readings = mine.length > 0 ? mine.map((r) => checked(r, topic)) : [unread(topic, "no_reading")];
      byTopic.set(topic, [...(byTopic.get(topic) ?? []), ...readings]);
    }
  });
  const merged = new Map([...byTopic].map(([topic, all]) => [topic, combine(topic, all)]));
  // A mask counts only when the topic it names is a fault in this pass.
  return [...merged.values()].map((r) =>
    r.verdict === "masked" && merged.get(r.by)?.verdict !== "fault" ? unread(r.topic, "bad_mask") : r,
  );
}

const fresh = (): TopicState => ({
  open: false,
  severity: "look",
  facts: [],
  firstSeenAt: null,
  quietSince: null,
  openedAt: null,
  toldAt: null,
  toldSeverity: null,
  closedAt: null,
  tell: null,
});

/** Negative ages count as 0. */
const age = (from: string, now: Date) => Math.max(0, now.getTime() - Date.parse(from));

/** A time ahead of the clock (the clock went back) counts as now, so nothing waits for the clock to catch up. */
function notAhead(t: TopicState, now: Date): TopicState {
  const at = (v: string | null) => (v !== null && Date.parse(v) > now.getTime() ? now.toISOString() : v);
  return { ...t, firstSeenAt: at(t.firstSeenAt), quietSince: at(t.quietSince), toldAt: at(t.toldAt), closedAt: at(t.closedAt) };
}

function due(t: TopicState, now: Date): NewsKind | null {
  if (t.toldAt === null) return "opened";
  if (rank(t.severity) > rank(t.toldSeverity)) return "worse";
  return age(t.toldAt, now) >= REMIND_MS[t.severity] ? "still" : null;
}

function onFault(before: TopicState, reading: FaultReading, now: Date): TopicState {
  const at = now.toISOString();
  // A check that stopped answering does not lower what is known about an open fault.
  const severity = before.open && isUnread(reading.facts) ? before.severity : reading.severity;
  const t: TopicState = { ...before, severity, facts: reading.facts, quietSince: null, firstSeenAt: before.firstSeenAt ?? at };
  if (!t.open) {
    if (!reading.atOnce && age(t.firstSeenAt!, now) < CONFIRM_MS) return t;
    t.open = true;
    // Back before the all-clear was handed over: for the person it never stopped.
    t.openedAt = t.tell === "clear" ? t.openedAt : at;
  }
  t.tell = due(t, now);
  return t;
}

function onQuiet(t: TopicState, canClose: boolean, now: Date): TopicState {
  // Forgotten only at the second quiet pass in a row: else a fault seen at every other pass would never be told.
  if (!t.open) return t.quietSince === null ? { ...t, quietSince: now.toISOString() } : { ...t, firstSeenAt: null, quietSince: null };
  const quietSince = t.quietSince ?? now.toISOString();
  const cameBack = t.closedAt !== null && t.openedAt !== null && Date.parse(t.openedAt) - Date.parse(t.closedAt) < REOPEN_MS;
  if (!canClose || age(quietSince, now) < (cameBack ? LONG_QUIET_MS : QUIET_MS)) return { ...t, quietSince };
  // Nobody is told "right again" about something they never heard of.
  return { ...t, open: false, quietSince: null, firstSeenAt: null, closedAt: now.toISOString(), tell: t.toldAt === null ? null : "clear" };
}

function step(before: TopicState | undefined, reading: Reading, now: Date): TopicState | undefined {
  const t = before && notAhead(before, now);
  if (reading.verdict === "masked") return t;
  if (reading.verdict === "fault") return onFault(t ?? fresh(), reading, now);
  if (reading.verdict === "ok") return t && onQuiet(t, reading.canClose, now);
  // "Not there yet" is no fault, and no all-clear for a fault that was read. It does end one that only a broken check opened.
  return t && (t.open && !isUnread(t.facts) ? t : onQuiet(t, true, now));
}

/** A closed topic is remembered while it can still count as "came back soon". */
const worthKeeping = (t: TopicState, now: Date) =>
  t.open || t.tell !== null || t.firstSeenAt !== null || (t.closedAt !== null && age(t.closedAt, now) < REOPEN_MS);

const KIND_ORDER: Record<NewsKind, number> = { opened: 0, worse: 1, still: 2, clear: 3 };

function newsOf(topics: Record<string, TopicState>, now: Date): News[] {
  return Object.entries(topics)
    // An all-clear waits while a new fault of the same topic is being confirmed.
    .filter(([, t]) => t.tell !== null && !(t.tell === "clear" && t.firstSeenAt !== null))
    .map(([topic, t]) => ({ kind: t.tell!, topic, severity: t.severity, facts: t.facts, since: t.openedAt ?? now.toISOString() }))
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || rank(b.severity) - rank(a.severity) || a.topic.localeCompare(b.topic));
}

/** Moves each topic on. A topic that no probe declares any more is forgotten. */
export function judge(state: WatchState, readings: readonly Reading[], now: Date): { state: WatchState; news: News[] } {
  const topics: Record<string, TopicState> = {};
  for (const reading of readings) {
    const next = step(state.topics[reading.topic], reading, now);
    if (next && worthKeeping(next, now)) topics[reading.topic] = next;
  }
  return { state: { ...state, topics }, news: newsOf(topics, now) };
}

/** The news was handed over. */
export function markTold(state: WatchState, news: readonly News[], now: Date): WatchState {
  const topics = { ...state.topics };
  for (const { kind, topic, severity } of news) {
    const t = topics[topic];
    if (!t) continue;
    topics[topic] =
      kind === "clear" ? { ...t, tell: null, toldAt: null, toldSeverity: null } : { ...t, tell: null, toldAt: now.toISOString(), toldSeverity: severity };
  }
  return { ...state, topics };
}
