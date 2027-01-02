import "server-only";

// The public side of the folder. boundary.test.ts refuses any other way in.
export { httpSender } from "./http-sender";
export { type MailboxMessage, mailboxSender, readMailbox } from "./mailbox";
export { type Email, type EmailContent, renderEmail } from "./message";
export { dropWaiting, type EmailDb, type EmailLimits, type QueueInput, type QueueResult, queueEmail } from "./outbox";
export { type EmailKeys, emailKeys } from "./seal";
export type { Sender, SendResult } from "./sender";
export { type EmailSettings, readEmailSettings } from "./settings";
export { type EmailEvent, type EmailStatus, emailStatus, runEmailTick, startEmailWorker, type WorkerDeps } from "./worker";
