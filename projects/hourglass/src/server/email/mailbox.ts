import "server-only";
import type { Email } from "./message";
import type { Sender } from "./sender";

// A provider for development and tests: it keeps the messages in this process, where a route can read them. Next
// compiles the start-up code and the routes as separate bundles, so the messages live on globalThis.

export type MailboxMessage = Email & { id: string; at: string };

const MAX = 500;
const MAILBOX = Symbol.for("email.mailbox");
const shared = globalThis as typeof globalThis & { [MAILBOX]?: Map<string, MailboxMessage> };
const kept = () => (shared[MAILBOX] ??= new Map());
const sameCase = (address: string) => address.trim().toLowerCase();

/** As a provider does with its key, it takes a second message under the same id and keeps only the first. */
export function mailboxSender(): Sender {
  return async ({ to, subject, text, html }, { id }) => {
    const messages = kept();
    if (!messages.has(id)) messages.set(id, { id, to, subject, text, html, at: new Date().toISOString() });
    for (const oldest of messages.keys()) {
      if (messages.size <= MAX) break;
      messages.delete(oldest);
    }
    return { ok: true, providerId: null };
  };
}

/** What was sent to one address, newest first. */
export const readMailbox = (to: string): MailboxMessage[] => [...kept().values()].filter((m) => sameCase(m.to) === sameCase(to)).reverse();
