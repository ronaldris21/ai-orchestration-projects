import postgres from "postgres";
import { afterEach, describe, expect, it, vi } from "vitest";
import { THROWAWAY_NAME } from "../../scripts/lib/db";
import { assertDevOrThrowawayClient, assertLocalDevClient, assertLocalDevTarget, type DbTargetSpec, dbClientProblem, dbTargetProblem, localDevTargetProblem, THROWAWAY_DB_NAME } from "./target-guard";

const DEV = "postgres://app:secret@localhost:54321/app";
afterEach(() => vi.unstubAllEnvs());

describe("localDevTargetProblem", () => {
  it.each([DEV, "postgres://app:x@127.0.0.1:54321/app", "postgres://app:x@[::1]:54321/app"])("allows %s", (url) => {
    expect(localDevTargetProblem(url)).toBeNull();
  });

  it.each([
    ["the URL's own port is the testing server", "postgres://app:x@localhost:54322/app", /port 54322/],
    ["the URL's own port is the production server", "postgres://app:x@localhost:54323/app", /port 54323/],
    ["the port is missing", "postgres://app:x@localhost/app", /port/],
    ["?port= points the client at another port", `${DEV}?port=54323`, /query/],
    ["?port= points the client at a harmless port", `${DEV}?port=9`, /query/],
    ["?host= points the client at another machine", `${DEV}?host=prod.example.com`, /query/],
    ["?host= names a unix socket", `${DEV}?host=/var/run/postgresql`, /query/],
    ["any other query option", `${DEV}?sslmode=disable`, /query/],
    ["the host is not local", "postgres://app:x@db.example.com:54321/app", /local/],
    ["the URL is unreadable", "not a url", /DATABASE_URL/],
    ["the URL is missing", undefined, /DATABASE_URL/],
  ])("refuses when %s", (_, url, why) => {
    expect(localDevTargetProblem(url)).toMatch(why);
  });

  it.each([
    ["PGPORT", "54323"],
    ["PGHOST", "prod.example.com"],
    ["PGHOSTADDR", "10.0.0.5"],
    ["PGSERVICE", "prod"],
  ])("refuses a clean dev URL while %s is set in the environment", (name, value) => {
    vi.stubEnv(name, value);
    expect(localDevTargetProblem(DEV)).toMatch(new RegExp(name));
  });

  it("refuses a port-less URL that PGPORT would complete", () => {
    vi.stubEnv("PGPORT", "54323");
    expect(localDevTargetProblem("postgres://app:x@localhost/app")).toMatch(/PGPORT/);
  });

  it("never puts the URL, a password or an environment value in the reason", () => {
    vi.stubEnv("PGHOST", "host-secret-value");
    const reasons = [
      localDevTargetProblem("postgres://app:hunter2pass@localhost:54323/app"),
      localDevTargetProblem(`postgres://app:hunter2pass@localhost:54321/app?host=evil.example`),
      localDevTargetProblem(DEV),
    ].join("\n");
    for (const leaked of ["hunter2pass", "postgres://", "host-secret-value", "evil.example"]) expect(reasons).not.toContain(leaked);
  });
});

describe("assertLocalDevTarget", () => {
  it("returns for the development URL and throws the reason otherwise", () => {
    expect(() => assertLocalDevTarget(DEV)).not.toThrow();
    expect(() => assertLocalDevTarget(`${DEV}?port=54323`)).toThrow(/query/);
  });
});

describe("assertLocalDevClient: judges what the client will really connect to", () => {
  const client = (url: string) => {
    const sql = postgres(url, { max: 1 });
    void sql.end();
    return sql;
  };

  it("accepts a client on the development port", () => {
    expect(() => assertLocalDevClient(client(DEV))).not.toThrow();
  });

  it.each([
    ["?port=", `${DEV}?port=54323`, /port 54323/],
    ["?host=", `${DEV}?host=prod.example.com`, /port|local/],
    ["a testing-server URL", "postgres://app:x@localhost:54322/app", /port 54322/],
  ])("refuses a client built with %s", (_, url, why) => {
    expect(() => assertLocalDevClient(client(url))).toThrow(why);
  });

  it("refuses a client whose port came from PGPORT", () => {
    vi.stubEnv("PGPORT", "54323");
    expect(() => assertLocalDevClient(client("postgres://app:x@localhost/app"))).toThrow(/port 54323/);
  });

  it("refuses a client whose host came from PGHOST", () => {
    vi.stubEnv("PGHOST", "prod.example.com");
    vi.stubEnv("PGPORT", "54321");
    expect(() => assertLocalDevClient(client("postgres:///app"))).toThrow(/local/);
  });
});

describe("a client that skips the network", () => {
  const withOptions = (url: string, options: postgres.Options<Record<string, postgres.PostgresType>>) => {
    const sql = postgres(url, { max: 1, ...options });
    void sql.end();
    return sql;
  };

  it("is refused when its options set a unix socket path", () => {
    expect(() => assertLocalDevClient(withOptions(DEV, { path: "/tmp/pg.sock" }))).toThrow(/socket/);
  });

  it("is refused when its options supply their own socket", () => {
    expect(() => assertLocalDevClient(withOptions(DEV, { socket: () => { throw new Error("never opened"); } }))).toThrow(/socket/);
  });

  it("is refused when ?host= names a socket directory", () => {
    expect(() => assertLocalDevClient(postgres(`${DEV}?host=/var/run/postgresql`, { max: 1 }))).toThrow(/socket|port|local/);
  });
});

describe("assertDevOrThrowawayClient: where seeds may add rows without resetting", () => {
  const client = (url: string, options: postgres.Options<Record<string, postgres.PostgresType>> = {}) => {
    const sql = postgres(url, { max: 1, ...options });
    void sql.end();
    return sql;
  };
  const TESTING = "postgres://app:x@localhost:54322";

  it.each([
    ["the development database", DEV],
    ["a ci_ throwaway on the testing server", `${TESTING}/ci_1796580869223_6e89af`],
    ["a preview_ throwaway on the testing server", `${TESTING}/preview_1796580869223_0a1b2c`],
    ["a throwaway reached as 127.0.0.1", "postgres://app:x@127.0.0.1:54322/ci_1796580869223_6e89af"],
  ])("allows %s", (_, url) => {
    expect(() => assertDevOrThrowawayClient(client(url))).not.toThrow();
  });

  it.each([
    ["production, whatever the name", "postgres://app:x@localhost:54323/ci_1796580869223_6e89af", /port 54323/],
    ["production's own database", "postgres://app:x@localhost:54323/hourglass", /port 54323/],
    ["the testing server's main database", `${TESTING}/hourglass_test`, /ci_|preview_|throwaway/],
    ["a rehearsal copy", `${TESTING}/rehearsal_1796580869223_6e89af`, /throwaway/],
    ["a malformed throwaway name", `${TESTING}/ci_123`, /throwaway/],
    ["the postgres database", `${TESTING}/postgres`, /throwaway/],
    ["a throwaway name on another machine", "postgres://app:x@db.example.com:54322/ci_1796580869223_6e89af", /local/],
    ["an unrelated port", "postgres://app:x@localhost:5432/ci_1796580869223_6e89af", /port 5432/],
    ["?port= redirecting a throwaway URL to production", `${TESTING}/ci_1796580869223_6e89af?port=54323`, /port 54323/],
    ["?host= redirecting a throwaway URL", `${TESTING}/ci_1796580869223_6e89af?host=prod.example.com`, /port|local/],
  ])("refuses %s", (_, url, why) => {
    expect(() => assertDevOrThrowawayClient(client(url))).toThrow(why);
  });

  it("refuses a throwaway URL whose options add a unix socket path", () => {
    expect(() => assertDevOrThrowawayClient(client(`${TESTING}/ci_1796580869223_6e89af`, { path: "/tmp/pg.sock" }))).toThrow(/socket/);
  });

  it("refuses a throwaway URL whose port came from PGPORT", () => {
    vi.stubEnv("PGPORT", "54323");
    expect(() => assertDevOrThrowawayClient(client("postgres://app:x@localhost/ci_1796580869223_6e89af"))).toThrow(/port 54323/);
  });

  it("uses the same throwaway name pattern as the throwaway database factory", () => {
    expect(THROWAWAY_DB_NAME.source).toBe(THROWAWAY_NAME.source);
  });
});

describe("dbClientProblem: what the resolved client will use", () => {
  const spec: DbTargetSpec = { label: "a test", ports: [54322], names: [/^ok_\d+$/] };
  const opts = (o: Partial<Parameters<typeof dbClientProblem>[0]["options"]> = {}) => ({
    options: { host: ["localhost"], port: [54322], database: "ok_1", ...o },
  });

  it("accepts a client on the spec's host, port and name", () => {
    expect(dbClientProblem(opts(), spec)).toBeNull();
  });
  it("treats [::1] and ::1 as one host on both sides", () => {
    expect(dbClientProblem(opts({ host: ["::1"] }), { ...spec, hosts: ["[::1]"] })).toBeNull();
    expect(dbClientProblem(opts({ host: ["[::1]"] }), { ...spec, hosts: ["::1"] })).toBeNull();
  });
  it("refuses a unix socket path, a socket option, a second host, another port and another name", () => {
    expect(dbClientProblem(opts({ path: "/tmp/s" }), spec)).toMatch(/socket/);
    expect(dbClientProblem(opts({ socket: () => null }), spec)).toMatch(/socket/);
    expect(dbClientProblem(opts({ host: ["localhost", "localhost"] }), spec)).toMatch(/one host/);
    expect(dbClientProblem(opts({ port: [54323] }), spec)).toMatch(/port 54323/);
    expect(dbClientProblem(opts({ database: "other" }), spec)).toMatch(/name|database/);
  });
});

describe("dbTargetProblem on the development spec still behaves like CLK-17's guard", () => {
  const dev: DbTargetSpec = { label: "the development", ports: [54321] };
  it("refuses a query string, a fragment, %-encoding and multiple hosts, and accepts the plain URL", () => {
    expect(dbTargetProblem(DEV, dev, {})).toBeNull();
    for (const bad of [`${DEV}?sslmode=disable`, `${DEV}#x`, "postgres://a:b@localhost:54321/%61pp", "postgres://a:b@localhost:54321,localhost:54323/app"]) {
      expect(dbTargetProblem(bad, dev, {})).not.toBeNull();
    }
  });
});
