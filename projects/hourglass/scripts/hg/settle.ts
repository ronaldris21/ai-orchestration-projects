import type { Page } from "@playwright/test";
import type { Command } from "./args";

/** What a step must have caused before it can report ok: nothing, any request, or a write that finished without error. */
export type Expect = "none" | "request" | "write";
export type WriteRecord = { method: string; path: string; status: number | null; error?: string; redirect?: string };
export type SettleResult = { ok: true; writes: WriteRecord[] } | { ok: false; error: string; writes: WriteRecord[] };
export type Mark = { seq: number; at: number };
export type Clock = { now(): number; sleep(ms: number): Promise<void> };

export const QUIET_MS = 500;
export const DEADLINE_MS = 10_000;
export const POLL_MS = 50;

export const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

type Entry = { seq: number; record: WriteRecord; write: boolean; done: boolean };

const failure = (w: WriteRecord) => w.error !== undefined || (w.status !== null && w.status >= 400);
const describe = (w: WriteRecord) => `${w.method} ${w.path}`;
const outcome = (w: WriteRecord) => w.error ?? String(w.status);

/** Follows the page's own requests on the target origin, keyed by the request object. Requests off the target are ignored. */
export class RequestTracker {
  private readonly entries = new Map<object, Entry>();
  private seq = 0;
  private activity: number;

  constructor(
    private readonly target: URL,
    private readonly clock: Clock = realClock,
  ) {
    this.activity = clock.now();
  }

  started(req: object, method: string, url: string) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    if (parsed.origin !== this.target.origin) return;
    this.seq += 1;
    const m = method.toUpperCase();
    this.entries.set(req, { seq: this.seq, record: { method: m, path: parsed.pathname, status: null }, write: !READ_METHODS.has(m), done: false });
    this.activity = this.clock.now();
  }

  /** The response head arrived: the server has handled the request, whatever happens to the body. */
  responded(req: object, status: number, redirect?: string) {
    const entry = this.entries.get(req);
    if (!entry) return;
    entry.record.status = status;
    if (redirect) entry.record.redirect = redirect;
  }

  finished(req: object, status: number | null) {
    const entry = this.entries.get(req);
    if (!entry) return;
    entry.record.status = status ?? entry.record.status;
    entry.done = true;
    this.activity = this.clock.now();
  }

  /** A request that fails after its response head arrived (the page navigated away from the body) did reach the server. */
  failed(req: object, errorText: string) {
    const entry = this.entries.get(req);
    if (!entry) return;
    if (entry.record.status === null) entry.record.error = errorText;
    entry.done = true;
    this.activity = this.clock.now();
  }

  /** The sequence number and time before an action. */
  mark(): Mark {
    return { seq: this.seq, at: this.clock.now() };
  }

  /** Requests and writes that started after the mark, every write still pending, and when the target last saw activity. */
  since(m: Mark) {
    const after = [...this.entries.values()].filter((e) => e.seq > m.seq);
    return {
      requests: after.length,
      writes: after.filter((e) => e.write).map((e) => ({ ...e.record })),
      pendingWrites: this.pendingWrites(),
      lastActivity: this.activity,
    };
  }

  pendingWrites(): WriteRecord[] {
    return [...this.entries.values()].filter((e) => e.write && !e.done).map((e) => ({ ...e.record }));
  }

  pendingSeqs(): number[] {
    return [...this.entries.values()].filter((e) => e.write && !e.done).map((e) => e.seq);
  }

  writesBySeq(seqs: readonly number[]): { record: WriteRecord; done: boolean }[] {
    return [...this.entries.values()].filter((e) => seqs.includes(e.seq)).map((e) => ({ record: { ...e.record }, done: e.done }));
  }
}

/** Where a server action told the page to go (`x-action-redirect: /tracker;push`), as a path, or undefined. */
export function actionRedirect(headers: Record<string, string>): string | undefined {
  const target = headers["x-action-redirect"]?.split(";")[0];
  return target?.startsWith("/") && !target.startsWith("//") ? target : undefined;
}

/** The redirect of the last write that asked for one: the page must get there before the step can report ok. */
export function pendingRedirect(writes: readonly WriteRecord[]): string | undefined {
  return [...writes].reverse().find((w) => w.redirect !== undefined)?.redirect;
}

/** Feeds the page's request, response and finish events to a tracker. */
export function attachTracker(page: Page, target: URL, clock: Clock = realClock): RequestTracker {
  const tracker = new RequestTracker(target, clock);
  page.on("request", (req) => tracker.started(req, req.method(), req.url()));
  page.on("response", (res) => tracker.responded(res.request(), res.status(), actionRedirect(res.headers())));
  page.on("requestfinished", (req) => tracker.finished(req, null));
  page.on("requestfailed", (req) => tracker.failed(req, req.failure()?.errorText ?? "request failed"));
  return tracker;
}

/**
 * What the step must have caused: a timer start or stop writes, a submit sends a request, and so does an accepted dialog
 * or a click on a submit button (`submitsForm`, false when a dialog opened: a dismissed confirm cancels the submit). Without that expectation a click would settle after QUIET_MS of silence,
 * and a loaded browser can take longer than that to send the request.
 */
export function expectFor(command: Command, dialogAccepted: boolean, submitsForm = false): Expect {
  if (command.name === "timer") return command.action === "state" ? "none" : "write";
  if ((command.name === "fill" || command.name === "select") && command.submit) return "request";
  if (command.name === "click" && submitsForm) return "request";
  return dialogAccepted ? "request" : "none";
}

const seconds = DEADLINE_MS / 1000;

function unmet(expect: Expect, writes: WriteRecord[], requests: number): string | null {
  if (expect === "write" && !writes.some((w) => w.status !== null && !failure(w))) return `no write observed after ${seconds} s`;
  if (expect === "request" && requests === 0) return `submit produced no request in ${seconds} s`;
  return null;
}

/**
 * Resolves ok once the step's expectation holds, no write is pending and the target has been quiet for QUIET_MS.
 * A write that failed, never finished or never came is a failure, never an ok.
 */
export async function settle(t: RequestTracker, m: Mark, expect: Expect, clock: Clock = realClock): Promise<SettleResult> {
  for (;;) {
    const s = t.since(m);
    const failed = s.writes.find(failure);
    if (failed) return { ok: false, error: `write failed: ${describe(failed)} → ${outcome(failed)}`, writes: s.writes };
    const now = clock.now();
    const quiet = s.pendingWrites.length === 0 && now - Math.max(s.lastActivity, m.at) >= QUIET_MS;
    if (quiet && unmet(expect, s.writes, s.requests) === null) return { ok: true, writes: s.writes };
    if (now - m.at >= DEADLINE_MS) {
      const pending = s.pendingWrites[0];
      const error = pending ? `write still pending after ${seconds} s: ${describe(pending)}` : (unmet(expect, s.writes, s.requests) ?? `network never went quiet after ${seconds} s`);
      return { ok: false, error, writes: s.writes };
    }
    await clock.sleep(POLL_MS);
  }
}

/** Waits for every write pending now, whichever step started it. */
export async function drain(t: RequestTracker, clock: Clock = realClock): Promise<SettleResult> {
  const seqs = t.pendingSeqs();
  const start = clock.now();
  for (;;) {
    const watched = t.writesBySeq(seqs);
    const writes = watched.map((w) => w.record);
    const failed = writes.find(failure);
    if (failed) return { ok: false, error: `write failed: ${describe(failed)} → ${outcome(failed)}`, writes };
    const pending = watched.find((w) => !w.done);
    if (!pending) return { ok: true, writes };
    if (clock.now() - start >= DEADLINE_MS) return { ok: false, error: `write still pending after ${seconds} s: ${describe(pending.record)}`, writes };
    await clock.sleep(POLL_MS);
  }
}
