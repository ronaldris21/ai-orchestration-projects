import "server-only";
import type { Email } from "./message";

/** `code` is ours, never the provider's words: `timeout`, `network`, `http-<status>` or `bad-answer`. */
export type SendResult = { ok: true; providerId: string | null } | { ok: false; retry: boolean; code: string };

/** Hands one message over. `id` is the idempotency key: a second call with the same id must not send a second message. */
export type Sender = (e: Email, o: { id: string; signal: AbortSignal }) => Promise<SendResult>;
