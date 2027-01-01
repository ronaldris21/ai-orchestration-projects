import "server-only";

// What the rest of the app may import (boundary.test.ts).
export { type Email, type EmailContent, renderEmail } from "./message";
export { type EmailDb, type EmailLimits, type QueueInput, type QueueResult, queueEmail } from "./outbox";
export { type EmailKeys, emailKeys } from "./seal";
export type { Sender, SendResult } from "./sender";
export { type EmailSettings, readEmailSettings } from "./settings";
export { type EmailEvent, type EmailStatus, emailStatus, runEmailTick, startEmailWorker, type WorkerDeps } from "./worker";
