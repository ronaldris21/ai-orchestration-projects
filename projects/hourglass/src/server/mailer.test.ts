import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailStatus, WorkerDeps } from "@/server/email";
import { mailer, mailHealth, startMailWorker } from "./mailer";

const started = vi.hoisted(() => vi.fn<(d: WorkerDeps) => { stop(): void }>());
const status = vi.hoisted(() => vi.fn<() => EmailStatus>());
vi.mock("@/server/email", async (original) => ({ ...(await original<typeof import("@/server/email")>()), startEmailWorker: started, emailStatus: status }));

const APP = { version: "abc123", env: "test" };
const CANARY = "canary-7f3a";
const HTTP = { EMAIL_TRANSPORT: "http", EMAIL_HTTP_URL: `https://mail.example.com/${CANARY}`, EMAIL_HTTP_KEY: `key-${CANARY}`, EMAIL_FROM: `${CANARY}@example.com` };
const set = (env: Record<string, string | undefined>) => Object.entries(env).forEach(([name, value]) => vi.stubEnv(name, value));
beforeEach(() =>
  set({ APP_ENV: "testing", EMAIL_TRANSPORT: "", DATABASE_URL: undefined, BETTER_AUTH_SECRET: "a-test-secret-of-some-length-0001", BETTER_AUTH_URL: "http://localhost:3100", APP_URL: undefined }),
);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  started.mockReset();
});

/** Fails the test on any use. */
const untouched = new Proxy({} as Parameters<ReturnType<typeof mailer>["queue"]>[0], {
  get: (_, name) => {
    throw new Error(`the database was used: ${String(name)}`);
  },
});
const message = { kind: "reset-password", to: `${CANARY}@example.test`, content: { subject: "Hi", paragraphs: ["Hi"], footer: "Bye" }, expiresAt: new Date(Date.now() + 60_000) } as const;

describe("where the mailbox is allowed", () => {
  it.each(["development", "testing", "e2e", "preview"])("%s", (env) => {
    set({ EMAIL_TRANSPORT: "mailbox", APP_ENV: env });
    expect(mailer().transport).toBe("mailbox");
  });

  it.each(["production", "rehearsal", undefined, "", "Development", "staging"])("not when APP_ENV is %s", (env) => {
    set({ EMAIL_TRANSPORT: "mailbox", APP_ENV: env });
    expect(() => mailer()).toThrow(/EMAIL_TRANSPORT/);
  });
});

describe("mailer", () => {
  it("is off without settings: it says so and queues nothing", async () => {
    set({ BETTER_AUTH_SECRET: undefined, BETTER_AUTH_URL: undefined });
    expect(mailer().transport).toBe("off");
    expect(await mailer().queue(untouched, message)).toEqual({ ok: false, reason: "off" });
  });

  it("sends through the provider in production", async () => {
    set({ ...HTTP, APP_ENV: "production" });
    expect(mailer().transport).toBe("http");
    await expect(mailer().queue(untouched, message)).rejects.toThrow("the database was used");
  });

  it.each([
    ["EMAIL_HTTP_KEY", { EMAIL_HTTP_KEY: "" }],
    ["EMAIL_HTTP_URL", { EMAIL_HTTP_URL: `http://mail.example.com/${CANARY}` }],
    ["BETTER_AUTH_SECRET", { BETTER_AUTH_SECRET: "" }],
    ["BETTER_AUTH_URL", { BETTER_AUTH_URL: undefined }],
    ["BETTER_AUTH_URL", { BETTER_AUTH_URL: `${CANARY} not a url` }],
  ])("names %s when email is on without it, and shows no value", (name, env) => {
    set({ ...HTTP, ...env });
    expect(() => mailer()).toThrow(name);
    expect(() => mailer()).not.toThrow(CANARY);
  });

  it("refuses a link to another site, whatever the caller says", async () => {
    set({ EMAIL_TRANSPORT: "mailbox" });
    const content = { ...message.content, action: { label: "Open", url: "https://elsewhere.example.com/t/1" } };
    await expect(mailer().queue(untouched, { ...message, content })).rejects.toThrow("the app's own origin");
  });
});

describe("startMailWorker", () => {
  const lines: string[] = [];
  const start = (): WorkerDeps => {
    lines.length = 0;
    startMailWorker((line) => lines.push(line), APP);
    return started.mock.calls[0]![0];
  };

  it.each([
    ["off", {}],
    ["mailbox", { EMAIL_TRANSPORT: "mailbox" }],
    ["http", HTTP],
  ])("starts with %s, also while DATABASE_URL is not set", (transport, env) => {
    set(env);
    expect(start().via.transport).toBe(transport);
  });

  it("writes one line per event", () => {
    start().log({ evt: "email_failed", id: null, kind: "reset-password", attempts: 3, code: "expired", ms: 1 });
    expect(lines.map((l) => JSON.parse(l))).toEqual([expect.objectContaining({ level: "error", evt: "email_failed", code: "expired", app: APP })]);
  });

  it("writes at most one line a minute while the database is away, without its words", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { failed } = start();
    for (let i = 0; i < 30; i++) {
      failed(new Error(`${CANARY} is away`));
      vi.advanceTimersByTime(2_000);
    }
    expect(lines).toHaveLength(1);
    failed(new Error(CANARY));
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: "error", evt: "email_tick" });
    expect(lines.join()).not.toContain(CANARY);
  });

  it("writes the counts when they change, and at least once an hour", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const counted = start().counted!;
    const found = (failedLastDay: number, oldestDueSeconds: number | null) => {
      counted({ transport: "http", failedLastDay, oldestDueSeconds, lastTickAt: null });
      vi.advanceTimersByTime(60_000);
    };
    found(0, null);
    found(0, 5); // within the worker's own pace
    found(0, null);
    expect(lines).toHaveLength(1);
    found(2, 300);
    found(2, 360);
    expect(lines.slice(1).map((l) => JSON.parse(l))).toMatchObject([
      { evt: "email_status", transport: "http", failedLastDay: 2, waitingSeconds: 300 },
      { failedLastDay: 2, waitingSeconds: 360 },
    ]);
    for (let minute = 0; minute < 61; minute++) found(2, 360);
    expect(lines).toHaveLength(4);
  });
});

describe("mailHealth, which anybody can read", () => {
  const now = new Date("2027-01-01T12:00:00Z");
  const fine: EmailStatus = { transport: "http", oldestDueSeconds: null, failedLastDay: 0, lastTickAt: "2027-01-01T11:59:58Z" };

  it.each<[string, Partial<EmailStatus>, string]>([
    ["a worker that keeps up", {}, "ok"],
    ["email that is off", { transport: "off" }, "ok"],
    ["messages that failed: the log counts them", { failedLastDay: 3 }, "ok"],
    ["a message that is two minutes late", { oldestDueSeconds: 120 }, "ok"],
    ["a message that is later than that", { oldestDueSeconds: 121 }, "late"],
    ["a worker that stopped over two minutes ago", { lastTickAt: "2027-01-01T11:57:59Z" }, "late"],
    ["a worker that never finished a round", { lastTickAt: null }, "late"],
  ])("%s", (_what, over, health) => {
    status.mockReturnValue({ ...fine, ...over });
    expect(mailHealth(now)).toBe(health);
  });
});
