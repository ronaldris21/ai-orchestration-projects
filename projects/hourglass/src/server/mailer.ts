import "server-only";
import { getDb } from "@/db/client";
import { appBaseUrl } from "@/lib/app-origin";
import { type AppInfo, emailLine, emailStatusLine, emailTickLine } from "@/lib/error-log";
import {
  dropWaiting,
  type EmailContent,
  type EmailDb,
  emailKeys,
  type EmailLimits,
  type EmailSettings,
  type EmailStatus,
  emailStatus,
  httpSender,
  mailboxSender,
  queueEmail,
  type QueueResult,
  readEmailSettings,
  renderEmail,
  startEmailWorker,
} from "@/server/email";

// This product's side of email, and the only file that reads the environment for it. `@/server/email` knows neither.

export type EmailKind = "reset-password" | "password-changed" | "confirm-email" | "already-registered";
export type MailInput = { kind: EmailKind; to: string; content: EmailContent; expiresAt: Date };

/** Where the mailbox may be on. Anybody can read it, so anywhere else, an unknown environment included, it is refused. */
const MAILBOX_ENVS = ["development", "testing", "e2e", "preview"];
/** The two that are counted alone give an account back: no other message to the address may use up their count. */
const LIMITS: EmailLimits = { perRecipientHour: 5, perRecipientDay: 10, perKindHour: 200, countedAlone: ["reset-password", "password-changed"] satisfies EmailKind[] };
/** A worker that can't reach the database fails every 2 s. */
const FAILED_TICK_EVERY_MS = 60_000;
/** The worker runs every 2 s and counts once a minute: a message or a round that is later than this is late. */
const LATE_SECONDS = 120;
const COUNTS_EVERY_MS = 60 * 60_000;

/** What sending needs, or null when email is off. Throws an error that names the wrong setting, never its value. */
function outgoing() {
  const settings = readEmailSettings(process.env, { mailboxAllowed: MAILBOX_ENVS.includes(process.env.APP_ENV ?? "") });
  if (settings.transport === "off") return null;
  const secret = process.env.BETTER_AUTH_SECRET ?? "";
  if (secret === "") throw new Error("EMAIL_TRANSPORT is set, but BETTER_AUTH_SECRET is missing.");
  const origin = appBaseUrl(process.env)?.origin;
  if (!origin) throw new Error("EMAIL_TRANSPORT is set, but BETTER_AUTH_URL is not the address of this app.");
  return { transport: settings.transport, sender: settings.transport === "http" ? httpSender(settings) : mailboxSender(), keys: emailKeys(secret), origin };
}

function logLimited(kind: EmailKind) {
  const app = { version: process.env.APP_VERSION ?? "unknown", env: process.env.APP_ENV ?? "unknown" };
  process.stderr.write(`${emailLine({ evt: "email_limited", id: null, kind, attempts: 0, code: null, ms: 0, now: new Date(), app })}\n`);
}

/** `src/instrumentation.ts` calls this at boot and stops the server when it throws. */
export function mailer(): {
  transport: EmailSettings["transport"];
  /** The last step of the caller's own transaction: see `queueEmail`. */
  queue(tx: EmailDb, m: MailInput): Promise<QueueResult>;
} {
  const out = outgoing();
  return {
    transport: out?.transport ?? "off",
    async queue(tx, { kind, to, content, expiresAt }) {
      if (!out) return { ok: false, reason: "off" };
      const message = { kind, to, content: renderEmail(content, { appName: "Hourglass", origin: out.origin }), expiresAt };
      const result = await queueEmail(tx, message, { keys: out.keys, limits: LIMITS, on: true });
      if (!result.ok && result.reason === "limited") logLimited(kind);
      return result;
    },
  };
}

/** For an account that is deleted. Works with email off too: a message can wait from before. */
export async function dropWaitingMail(tx: EmailDb, address: string): Promise<void> {
  const secret = process.env.BETTER_AUTH_SECRET ?? "";
  // Without the secret no message was ever queued.
  if (secret !== "") await dropWaiting(tx, address, emailKeys(secret));
}

/** How long the longest-due message has waited, or 0 while the worker keeps up. */
const waitingSeconds = (s: EmailStatus) => ((s.oldestDueSeconds ?? 0) > LATE_SECONDS ? (s.oldestDueSeconds ?? 0) : 0);

/** For `/api/health`, which anybody can read: no transport and no count. Those are in the `email_status` log line. */
export function mailHealth(now = new Date()): "ok" | "late" {
  const s = emailStatus();
  const age = now.getTime() - Date.parse(s.lastTickAt ?? "");
  return waitingSeconds(s) === 0 && age <= LATE_SECONDS * 1000 ? "ok" : "late";
}

/** Starts the worker. With email off it still gives up on what waits past its date and cleans up. */
export function startMailWorker(write: (line: string) => void, app: AppInfo): void {
  let quietUntil = 0;
  let last = { counts: "", at: 0 };
  startEmailWorker({
    // Read on every use: without DATABASE_URL a round fails, not the boot.
    get db() {
      return getDb();
    },
    via: outgoing() ?? { transport: "off" },
    log: (e) => write(emailLine({ ...e, now: new Date(), app })),
    counted(s) {
      const now = new Date();
      const found = { transport: s.transport, failedLastDay: s.failedLastDay ?? 0, waitingSeconds: waitingSeconds(s) };
      const counts = JSON.stringify(found);
      if (counts === last.counts && now.getTime() - last.at < COUNTS_EVERY_MS) return;
      last = { counts, at: now.getTime() };
      write(emailStatusLine({ ...found, now, app }));
    },
    failed(err) {
      const now = new Date();
      if (now.getTime() < quietUntil) return;
      quietUntil = now.getTime() + FAILED_TICK_EVERY_MS;
      write(emailTickLine({ err, now, app }));
    },
  });
}
