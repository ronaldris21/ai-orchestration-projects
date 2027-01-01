// CLK-452: the product's side of email, end to end: a message queued in a transaction reaches the mailbox through the
// real worker and its timer, as the app's own database role. The worker claims any waiting row, so the file has its own
// database.
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db/client";
import { readMailbox, startEmailWorker, type WorkerDeps } from "@/server/email";
import { mailer, startMailWorker } from "@/server/mailer";
import { createMigratedThrowawayDb } from "../../scripts/lib/db";

const APP = { version: "abc123", env: "testing" };
const lines: string[] = [];
let own: Awaited<ReturnType<typeof createMigratedThrowawayDb>>;
let sql: postgres.Sql;
beforeAll(async () => {
  own = await createMigratedThrowawayDb("ci");
  sql = postgres(own.url, { max: 1, onnotice: () => {} });
  vi.stubEnv("DATABASE_URL", own.appUrl);
  vi.stubEnv("APP_ENV", "testing");
  vi.stubEnv("EMAIL_TRANSPORT", "mailbox");
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3100");
  startMailWorker((line) => lines.push(line), APP);
});
afterAll(async () => {
  startEmailWorker({} as WorkerDeps).stop(); // the one that runs: a second start gives it back
  await getDb().$client.end();
  await sql?.end();
  await own?.drop();
  vi.unstubAllEnvs();
});

const address = () => `canary-${randomUUID().slice(0, 8)}@example.test`;
const message = (to: string) => ({
  kind: "reset-password" as const,
  to,
  content: { subject: "Canary <subject>", paragraphs: ["A canary & a name"], action: { label: "Open", url: "http://localhost:3100/canary/token" }, footer: "Canary footer" },
  expiresAt: new Date(Date.now() + 3_600_000),
});

describe("mailer", () => {
  it("delivers a message queued in a transaction, and nothing of it reaches the log, the status or the row", async () => {
    const to = address();
    const queued = await getDb().transaction((tx) => mailer().queue(tx, message(to)));
    await vi.waitFor(() => expect(readMailbox(to)).toHaveLength(1), { timeout: 10_000, interval: 100 });
    const [got] = readMailbox(to);
    expect(got).toMatchObject({ id: queued.ok && queued.id, to, subject: "Canary <subject>" });
    for (const part of [got!.text, got!.html]) expect(part).toContain("http://localhost:3100/canary/token");
    expect(got!.html).toContain("A canary &amp; a name");
    expect(got!.html).toContain("Hourglass");

    await vi.waitFor(() => expect(lines.join()).toContain("email_sent"));
    // The round ends after its last message: health is right from then on, and this line says so.
    await vi.waitFor(() => expect(lines.join()).toContain("email_status"));
    const { GET } = await import("@/app/api/health/route");
    const health = (await (await GET()).json()) as { email: unknown };
    expect(health.email).toBe("ok");
    expect(lines.map((l) => JSON.parse(l))).toContainEqual(expect.objectContaining({ evt: "email_status", transport: "mailbox", failedLastDay: 0, waitingSeconds: 0 }));
    const stored = await sql`select row_to_json(o)::text as all from email_outbox o`;
    expect(stored).toHaveLength(1);
    expect(JSON.stringify([lines, health, stored])).not.toMatch(/canary|example\.test/i);
  });

  it("does not deliver what its transaction rolled back", async () => {
    const [gone, kept] = [address(), address()];
    await expect(
      getDb().transaction(async (tx) => {
        await mailer().queue(tx, message(gone));
        throw new Error("rolled back");
      }),
    ).rejects.toThrow("rolled back");
    await mailer().queue(getDb(), message(kept));
    await vi.waitFor(() => expect(readMailbox(kept)).toHaveLength(1), { timeout: 10_000, interval: 100 });
    expect(readMailbox(gone)).toEqual([]);
  });

  it("refuses the sixth message of an hour to one address, and logs that without the address", async () => {
    const to = address();
    const written = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      for (let i = 0; i < 5; i++) expect(await mailer().queue(getDb(), message(to))).toMatchObject({ ok: true });
      expect(await mailer().queue(getDb(), message(to))).toEqual({ ok: false, reason: "limited" });
      const logged = written.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("email_limited"));
      expect(logged.map((line) => JSON.parse(line))).toEqual([expect.objectContaining({ level: "warn", id: null, kind: "reset-password", attempts: 0, code: null, ms: 0 })]);
      expect(logged.join()).not.toMatch(/canary|example\.test/i);
    } finally {
      written.mockRestore();
    }
  });
});
