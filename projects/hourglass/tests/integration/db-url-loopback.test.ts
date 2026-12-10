import { describe, expect, it } from "vitest";
import { readEnvFile } from "../../scripts/lib/env";

// CLK-167: the database ports are published on 127.0.0.1 only. A dial to `localhost` tries ::1 first, where nothing
// listens, and 1 in ~16k of those dials gets the database's own port as its source port and connects to itself.
describe("database URLs from the env files", () => {
  it.each(["development", "testing"] as const)("%s dials the IPv4 loopback address, never a name that resolves to ::1", (env) => {
    const url = readEnvFile(env).DATABASE_URL;
    expect(url).toBeDefined();
    expect(new URL(url ?? "").hostname).toBe("127.0.0.1");
  });
});
