import postgres from "postgres";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertLocalDevClient, assertLocalDevTarget, localDevTargetProblem } from "./target-guard";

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
