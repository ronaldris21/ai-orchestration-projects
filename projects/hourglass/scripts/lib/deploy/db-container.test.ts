import { describe, expect, it } from "vitest";
import { type MemSettings, desiredService, desiredSettings, liveDrift, parseDuration, parseMemUsage, recreateDrift, upDbArgs } from "./db-container";

const compose = {
  name: "clockify",
  services: {
    "db-prod": {
      image: "postgres:18-alpine",
      mem_reservation: "536870912",
      oom_score_adj: -900,
      stop_grace_period: "1m0s",
      volumes: [{ type: "volume", source: "db-prod", target: "/var/lib/postgresql" }],
    },
    "db-test": { image: "postgres:18-alpine", mem_limit: "1610612736", memswap_limit: "3221225472", volumes: [{ type: "volume", source: "db-test" }] },
    "app-test": { image: "hourglass:none" },
  },
  volumes: { "db-prod": { name: "clockify_db-prod" }, "db-test": { name: "clockify_db-test" } },
};

const none: MemSettings = { memory: 0, memorySwap: 0, memoryReservation: 0, oomScoreAdj: 0, stopTimeoutS: null };

describe("desiredSettings", () => {
  it("reads compose's normalized bytes and Go durations", () => {
    expect(desiredSettings(compose, "db-prod")).toEqual({ memory: 0, memorySwap: 0, memoryReservation: 536870912, oomScoreAdj: -900, stopTimeoutS: 60 });
    expect(desiredSettings(compose, "db-test")).toEqual({ ...none, memory: 1610612736, memorySwap: 3221225472 });
  });

  it("treats absent keys as 0 / null", () => {
    expect(desiredSettings(compose, "app-test")).toEqual(none);
  });

  it("resolves the data volume's real name and the project", () => {
    expect(desiredService(compose, "db-prod")).toMatchObject({ volume: "clockify_db-prod", project: "clockify", image: "postgres:18-alpine" });
    expect(desiredService(compose, "app-test").volume).toBeNull();
  });

  it("throws on a missing service or unnormalized bytes", () => {
    expect(() => desiredSettings(compose, "db-staging")).toThrow(/no service "db-staging"/);
    expect(() => desiredSettings({ services: { x: { mem_limit: "1g" } } }, "x")).toThrow(/mem_limit: expected bytes/);
  });
});

describe("parseDuration / parseMemUsage", () => {
  it.each([["1m0s", 60], ["60s", 60], ["1m30s", 90], ["500ms", 0.5], ["1h0m0s", 3600]])("%s → %d s", (text, s) => {
    expect(parseDuration(text)).toBe(s);
  });

  it("refuses garbage durations", () => {
    expect(() => parseDuration("soon")).toThrow();
    expect(() => parseDuration("")).toThrow();
  });

  it.each([["180.9MiB / 7.75GiB", 189_687_398], ["1.5GiB / 7.75GiB", 1_610_612_736], ["512KiB / 1GiB", 524_288], ["12MB / 1GB", 12_000_000], ["0B / 0B", 0]])(
    "%s",
    (text, bytes) => {
      expect(parseMemUsage(text)).toBe(bytes);
    },
  );

  it("refuses a stats line it can't read", () => {
    expect(() => parseMemUsage("-- / --")).toThrow(/unreadable/);
  });
});

describe("drift", () => {
  const want: MemSettings = { memory: 0, memorySwap: 0, memoryReservation: 536870912, oomScoreAdj: -900, stopTimeoutS: 60 };

  it("splits live-updatable fields from recreate-only fields", () => {
    const have: MemSettings = { ...none, stopTimeoutS: 1 };
    expect(liveDrift(want, have)).toEqual(["memoryReservation"]);
    expect(recreateDrift(want, have)).toEqual(["oomScoreAdj", "stopTimeoutS"]);
  });

  it("is empty when the container matches", () => {
    expect(liveDrift(want, want)).toEqual([]);
    expect(recreateDrift(want, want)).toEqual([]);
  });

  it("ignores a stop timeout compose doesn't set", () => {
    expect(recreateDrift({ ...none }, { ...none, stopTimeoutS: 10 })).toEqual([]);
  });
});

describe("upDbArgs", () => {
  it("recreates only the named service: no deps, no build, no pull, waits for health", () => {
    const args = upDbArgs({ composeArgs: ["-f", "x.yml"], service: "db-prod" });
    expect(args.slice(0, 4)).toEqual(["compose", "-f", "x.yml", "up"]);
    expect(args).toEqual(expect.arrayContaining(["--no-deps", "--no-build", "--wait"]));
    expect(args.join(" ")).toContain("--pull never");
    expect(args.at(-1)).toBe("db-prod");
  });
});
