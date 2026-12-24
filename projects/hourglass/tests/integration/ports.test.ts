import { once } from "node:events";
import { type AddressInfo, createServer } from "node:net";
import { describe, expect, it } from "vitest";
import { claimPort } from "../../scripts/lib/ports";

// Claims are per-port locks on the testing server, shared by every parallel run. Each test file takes its own block of ports,
// far from 3300–3399 and keyed by pid, so another run's copy of this test is never a claimant here. The blocks stay under
// 32768, where Linux starts handing out ports on its own (macOS at 49152).
const BASE = 20_000 + (process.pid % 1_200) * 10;
const range = (from: number, n: number) => Array.from({ length: n }, (_, i) => BASE + from + i);

describe("claimPort: one claimant per port, from choosing it until release (CLK-90)", () => {
  it("hands 6 concurrent claimants 6 different ports out of 6", async () => {
    const ports = range(0, 6);
    const claims = await Promise.all(ports.map(() => claimPort({ ports, listens: async () => false })));
    try {
      expect(new Set(claims.map((c) => c.port)).size).toBe(6);
    } finally {
      await Promise.all(claims.map((c) => c.release()));
    }
  });

  it("refuses a seventh claimant while all six are held, and hands the port out again after release", async () => {
    const ports = range(0, 6);
    const claims = await Promise.all(ports.map(() => claimPort({ ports, listens: async () => false })));
    try {
      await expect(claimPort({ ports, listens: async () => false })).rejects.toThrow(/no free port/);
      await claims[2]!.release();
      const again = await claimPort({ ports, listens: async () => false });
      expect(again.port).toBe(claims[2]!.port);
      await again.release();
    } finally {
      await Promise.all(claims.map((c) => c.release()));
    }
  });

  it("skips a port that something already answers on, and does not keep its claim", async () => {
    const free = BASE + 9;
    // The OS picks the busy port, so nothing else holds it. once() rejects with the reason if listen fails.
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port: busy } = server.address() as AddressInfo;
    try {
      const claim = await claimPort({ ports: [busy, free] });
      expect(claim.port).toBe(free);
      await claim.release();
      const second = await claimPort({ ports: [free] });
      expect(second.port).toBe(free);
      await second.release();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
