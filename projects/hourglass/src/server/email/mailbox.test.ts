import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { mailboxSender, readMailbox } from "./mailbox";

const signal = new AbortController().signal;
const message = (to: string, subject = "Hi") => ({ to, subject, text: "text", html: "<p>html</p>" });
const address = () => `${randomUUID()}@example.test`;

describe("the mailbox", () => {
  it("gives an address its own messages, newest first, in any case", async () => {
    const [to, other] = [address(), address()];
    const send = mailboxSender();
    for (const subject of ["first", "second"]) expect(await send(message(to, subject), { id: randomUUID(), signal })).toEqual({ ok: true, providerId: null });
    await send(message(other), { id: randomUUID(), signal });
    expect(readMailbox(to).map((m) => m.subject)).toEqual(["second", "first"]);
    expect(readMailbox(` ${to.toUpperCase()} `)).toHaveLength(2);
    expect(readMailbox(to)[0]).toEqual({ id: expect.any(String), ...message(to, "second"), at: expect.stringMatching(/^\d{4}-.*Z$/) });
    expect(readMailbox(address())).toEqual([]);
  });

  it("keeps one message per id, as a provider does with its key", async () => {
    const [to, id] = [address(), randomUUID()];
    await mailboxSender()(message(to, "first"), { id, signal });
    await mailboxSender()(message(to, "again"), { id, signal });
    expect(readMailbox(to).map((m) => m.subject)).toEqual(["first"]);
  });

  it("holds 500 messages and drops the oldest", async () => {
    const [first, crowd] = [address(), address()];
    const send = mailboxSender();
    await send(message(first), { id: randomUUID(), signal });
    for (let i = 0; i < 499; i++) await send(message(crowd), { id: randomUUID(), signal });
    expect(readMailbox(first)).toHaveLength(1);
    await send(message(crowd), { id: randomUUID(), signal });
    expect(readMailbox(first)).toEqual([]);
    expect(readMailbox(crowd)).toHaveLength(500);
  });

  // The worker and the route that reads it are in separate bundles, each with its own copy of this file.
  it("is the same one for a second copy of the module", async () => {
    const to = address();
    await mailboxSender()(message(to), { id: randomUUID(), signal });
    vi.resetModules();
    const copy = await import("./mailbox");
    expect(copy.readMailbox).not.toBe(readMailbox);
    expect(copy.readMailbox(to)).toHaveLength(1);
  });
});
