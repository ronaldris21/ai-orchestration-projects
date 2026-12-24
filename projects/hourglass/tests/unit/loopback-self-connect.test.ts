import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";

// CLK-167: why the database host must be the literal 127.0.0.1. The published database port is in the OS's ephemeral
// source-port range and only IPv4 has a listener on it.
const servers: net.Server[] = [];
afterEach(() => Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r)))));

async function listenOnLoopback4(): Promise<number> {
  const server = net.createServer((s) => s.destroy());
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return (server.address() as net.AddressInfo).port;
}

const dial = (host: string, port: number) =>
  new Promise<net.Socket | NodeJS.ErrnoException>((resolve) => {
    const socket = net.connect({ host, port, localAddress: host, localPort: port, autoSelectFamily: false });
    socket.once("connect", () => resolve(socket));
    socket.once("error", resolve);
  });

describe("a loopback dial whose source port equals its destination port", () => {
  it("connects to itself on the address family with no listener: whatever it writes comes back", async () => {
    const port = await listenOnLoopback4();
    const socket = await dial("::1", port);
    expect(socket).toBeInstanceOf(net.Socket);
    const self = socket as net.Socket;
    try {
      expect(self.localPort).toBe(self.remotePort);
      const echoed = new Promise<Buffer>((r) => self.once("data", r));
      self.write(Buffer.from("startup"));
      expect((await echoed).toString()).toBe("startup");
    } finally {
      self.destroy();
    }
  });

  it("is refused on the address that has the listener, because the kernel will not give out the listener's port", async () => {
    const port = await listenOnLoopback4();
    const result = await dial("127.0.0.1", port);
    expect(result).toBeInstanceOf(Error);
    expect((result as NodeJS.ErrnoException).code).toMatch(/EADDRINUSE|EADDRNOTAVAIL/);
  });
});
