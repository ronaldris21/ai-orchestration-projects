// Reads the local mailbox of the app under test (CLK-452): what the app sent to one address, newest first.
import { type APIRequestContext, expect } from "@playwright/test";

export type MailboxMessage = { id: string; to: string; subject: string; text: string; html: string; at: string };

export async function messagesTo(request: APIRequestContext, to: string): Promise<MailboxMessage[]> {
  const res = await request.get("/api/mailbox", { params: { to } });
  expect(res.status()).toBe(200);
  return ((await res.json()) as { messages: MailboxMessage[] }).messages;
}

/** The newest message to `to` with this subject. The worker sends every 2 s, so it can take a moment to arrive. */
export async function messageTo(request: APIRequestContext, to: string, subject: string | RegExp): Promise<MailboxMessage> {
  const matches = (m: MailboxMessage) => (typeof subject === "string" ? m.subject === subject : subject.test(m.subject));
  let found: MailboxMessage | undefined;
  await expect
    .poll(async () => (found = (await messagesTo(request, to)).find(matches)) !== undefined, { timeout: 15_000, message: `no message "${subject}" to ${to}` })
    .toBe(true);
  return found!;
}
