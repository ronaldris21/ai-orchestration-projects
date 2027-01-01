import "server-only";

// The public side of the folder. boundary.test.ts refuses any other way in.
export { httpSender } from "./http-sender";
export { type Email, type EmailContent, renderEmail } from "./message";
export type { Sender, SendResult } from "./sender";
export { type EmailSettings, readEmailSettings } from "./settings";
