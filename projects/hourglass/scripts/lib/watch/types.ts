// The watch (CLK-56): the shapes of the core. Nothing in this folder knows which product it watches, and it imports
// only node: modules and its own files (tests/unit/watch-travels.test.ts). Words for messages come from the caller.

export type Severity = "look" | "bad";

/** `code` is a key of WatchConfig.words. A number is the only thing that comes from outside. */
export type Fact = { code: string; n?: number };

export type Reading =
  | { topic: string; verdict: "ok"; canClose: boolean }
  | { topic: string; verdict: "fault"; severity: Severity; facts: Fact[]; atOnce: boolean }
  | { topic: string; verdict: "masked"; by: string }
  | { topic: string; verdict: "not-there-yet" };

export type ReadContext = {
  now: Date;
  /** Aborted when the pass is over. */
  signal: AbortSignal;
  /** Keys given to `saw` in earlier passes. A probe answers "not there yet" only for what it never saw. */
  seen: ReadonlySet<string>;
  /** Call when something that may not exist everywhere was there (a field, a folder). Kept only when the probe answers. */
  saw(key: string): void;
  /** Where to start reading events: 60 minutes back, or the last good read when that is longer ago, at most 24 hours. */
  windowStart(source: string): Date;
  /** Call after `source` was read in full, up to `now`. Kept only when the probe also answers. */
  readDone(source: string): void;
};

/** Must give a reading for each of `topics`. One it leaves out, or a throw, is a fault of that topic. */
export type Probe = { topics: readonly string[]; read(ctx: ReadContext): Promise<Reading[]> };

export type NewsKind = "opened" | "worse" | "still" | "clear";
export type News = { kind: NewsKind; topic: string; severity: Severity; facts: Fact[]; since: string };

export type Message = { title: string; body: string; news: News[] };
/** Throws when the message was not handed over: it is then sent again in the next pass. */
export type Channel = { send(message: Message): Promise<void> };

export type Words = Record<string, (n: number) => string>;
export type WatchConfig = { product: string; probes: Probe[]; words: Words; channel: Channel; stateDir: string };

export type TopicState = {
  open: boolean;
  severity: Severity;
  facts: Fact[];
  /** Set while a fault waits for its second pass, and while it is open. */
  firstSeenAt: string | null;
  /** Open: quiet since when. Waiting for its second pass: set by one quiet pass, and a second one forgets the fault. */
  quietSince: string | null;
  openedAt: string | null;
  toldAt: string | null;
  toldSeverity: Severity | null;
  closedAt: string | null;
  /** News that is due and not yet handed over. */
  tell: NewsKind | null;
};

export type WatchState = {
  v: 1;
  lastPassAt: string | null;
  /** What probes have seen, by their own keys. */
  seen: string[];
  /** Source → the last good read. */
  readAt: Record<string, string>;
  topics: Record<string, TopicState>;
};
