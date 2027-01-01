// CLK-437: large downloads are sent in pieces, at the reader's pace. Over a raw socket, because a browser and an HTTP
// client read an answer as soon as it comes.
import { connect, type Socket } from "node:net";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/account";

test.use({ timezoneId: "UTC" });

const FILES = ["/reports/export?report=detailed&from=2026-01-01&to=2026-12-31", "/profile/export"];
const YOURS = "Your last file is still being sent. Try again when it has finished.";
const ENTRIES = 10_000;

/** Sends one request and reads nothing of the answer. */
async function send(page: Page, method: string, path: string): Promise<Socket> {
  const { hostname, port, host } = new URL(page.url());
  const cookies = await page.context().cookies();
  const socket = connect(Number(port), hostname);
  socket.on("error", () => {});
  socket.pause();
  await new Promise<void>((resolve) => socket.once("connect", resolve));
  socket.write(`${method} ${path} HTTP/1.1\r\nhost: ${host}\r\ncookie: ${cookies.map((c) => `${c.name}=${c.value}`).join("; ")}\r\n\r\n`);
  return socket;
}

for (const path of FILES) {
  test(`one open file for each person, until it is read or its connection closes: ${path.split("?")[0]}`, async ({ page, db, workspace }) => {
    // About 7 MB: far more than the connection itself takes from the server unread.
    await db`insert into time_entries (workspace_id, user_id, description, started_at, ended_at, duration_seconds)
      select ${workspace.id}, ${workspace.userId}, rpad(n || ' ', 650, 'x'), t, t + interval '1 minute', 60
      from generate_series(1, ${ENTRIES}::int) n, lateral (select timestamptz '2026-02-01Z' + n * interval '5 minutes' as t) at`;
    try {
      // As the pages link to it: with the workspace they show (CLK-379).
      const url = `${path}${path.includes("?") ? "&" : "?"}workspace=${workspace.id}`;
      await page.goto("/profile");
      const ask = async () => {
        const res = await page.request.get(url);
        const text = await res.text();
        return res.ok() ? text.split("\r\n").length - 2 : text;
      };
      const getsTheFile = (why: string) => expect.poll(ask, { message: why }).toBe(ENTRIES);

      const unread = await send(page, "GET", url);
      // Its answer has begun, so the file is made: what is left is only the reading.
      await new Promise<void>((resolve) => unread.once("readable", resolve));
      for (let i = 0; i < 20; i++) expect(await ask(), "still unread").toBe(YOURS);
      unread.destroy();
      await getsTheFile("closed while it was sent");

      // The two requests can reach the place in either order: only when the raw one was first is there a file being made to
      // close. Three round trips to the database give it a start.
      let making: Socket | undefined;
      const askWhileMade = async () => {
        making?.destroy();
        making = await send(page, "GET", url);
        for (let i = 0; i < 3; i++) await page.request.get("/api/health");
        return ask();
      };
      await expect.poll(askWhileMade).toBe(YOURS);
      making!.destroy();
      await getsTheFile("closed while it was made");

      const head = await send(page, "HEAD", url);
      const [answer] = await new Promise<Buffer[]>((resolve) => head.once("data", (data) => resolve([data])).resume());
      expect(answer!.toString()).toMatch(/^HTTP\/1\.1 405 /);
      expect(await ask(), "after HEAD").toBe(ENTRIES);
      head.destroy();
    } finally {
      await db`delete from time_entries where workspace_id = ${workspace.id}`;
    }
  });
}
