import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures/csp";
import { messagesTo } from "./fixtures/mailbox";

// CLK-452: nothing in the app sends a message yet, so this covers the way in that later specs use. No login is needed.
test("the mailbox asks whose messages, and has none for a stranger", async ({ request }) => {
  const res = await request.get("/api/mailbox", { maxRedirects: 0 });
  expect(res.status()).toBe(400);
  expect(await messagesTo(request, `${randomUUID()}@example.test`)).toEqual([]);
});
