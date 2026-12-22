import { type Server, createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { somethingListens } from "./ports";

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function listener(): Promise<number> {
  const server = createServer();
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (typeof address !== "object" || address === null) throw new Error("no address");
  return address.port;
}

async function closedPort(): Promise<number> {
  const port = await listener();
  await new Promise<void>((resolve) => servers.pop()?.close(() => resolve()));
  return port;
}

/** Blocks this process's event loop, the way a host at a load average of 50 starves it between two of its own callbacks. */
const stall = (ms: number) => {
  const until = Date.now() + ms;
  while (Date.now() < until) continue;
};

describe("somethingListens", () => {
  it("sees a listener and a free port", async () => {
    expect(await somethingListens(await listener())).toBe(true);
    expect(await somethingListens(await closedPort())).toBe(false);
  });

  it("still sees a listener after the event loop was starved for longer than its probe window", async () => {
    const port = await listener();
    const answer = somethingListens(port);
    stall(700);
    expect(await answer).toBe(true);
  });

  it("still sees a free port as free after the same starvation", async () => {
    const port = await closedPort();
    const answer = somethingListens(port);
    stall(700);
    expect(await answer).toBe(false);
  });
});
