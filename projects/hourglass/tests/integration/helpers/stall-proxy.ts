// A TCP proxy between a lock holder and Postgres that can delay or swallow the server's answers, to stall a lock
// check the way a starved host does. A close on either side destroys the other. URLs are rewritten, never printed.
import { type Socket, connect, createServer } from "node:net";

export type StallMode = "pass" | "blackhole" | { delayMs: number };

export type StallProxy = {
  port: number;
  /** `databaseUrl` with its host and port replaced by the proxy's. */
  urlFor: (databaseUrl: string) => string;
  set: (mode: StallMode) => void;
  close: () => Promise<void>;
};

export async function startStallProxy(target: { host: string; port: number }): Promise<StallProxy> {
  let mode: StallMode = "pass";
  const sockets = new Set<Socket>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const server = createServer((client) => {
    const upstream = connect(target.port, target.host);
    let lastAt = 0;
    for (const s of [client, upstream]) {
      sockets.add(s);
      s.on("error", () => {});
      s.on("close", () => {
        sockets.delete(s);
        client.destroy();
        upstream.destroy();
      });
    }
    client.on("data", (d) => upstream.write(d));
    upstream.on("data", (d) => {
      if (mode === "blackhole") return;
      const delay = mode === "pass" ? 0 : mode.delayMs;
      const at = Math.max(Date.now() + delay, lastAt);
      lastAt = at;
      if (at <= Date.now()) return void client.write(d);
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!client.destroyed) client.write(d);
      }, at - Date.now());
      timers.add(timer);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    port,
    urlFor: (databaseUrl) => {
      const url = new URL(databaseUrl);
      url.hostname = "127.0.0.1";
      url.port = String(port);
      return url.toString();
    },
    set: (next) => void (mode = next),
    close: async () => {
      for (const t of timers) clearTimeout(t);
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
