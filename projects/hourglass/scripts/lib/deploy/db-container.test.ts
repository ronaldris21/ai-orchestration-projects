import { beforeEach, describe, expect, it, vi } from "vitest";
import { type MemSettings, applyLiveMemory, composeContainer, dbDrift, desiredService, desiredSettings, liveDrift, parseDuration, parseMemUsage, recreateDrift } from "./db-container";
import { run } from "./exec";

vi.mock("./exec", () => {
  const run = vi.fn();
  return { run, must: run };
});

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
    "db-dev": { image: "postgres:18-alpine" },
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

describe("docker reads (run mocked)", () => {
  const ID = "a".repeat(64);
  const volume = "clockify_db-prod";
  const target = { composeArgs: ["-f", "x.yml"], service: "db-prod" as const, expect: { project: "clockify", volume } };
  const matching = {
    Id: ID,
    Image: "sha256:img",
    HostConfig: { Memory: 0, MemorySwap: 0, MemoryReservation: 536870912, OomScoreAdj: -900 },
    Config: { StopTimeout: 60, Labels: { "com.docker.compose.project": "clockify" } },
    Mounts: [{ Type: "volume", Name: volume, Destination: "/var/lib/postgresql" }],
    State: { Running: true, Health: { Status: "healthy" } },
  };
  const calls: string[][] = [];
  let world: { service: string[]; onVolume: string[]; inspect: object; stats: string | null };

  beforeEach(() => {
    calls.length = 0;
    world = { service: [ID], onVolume: [ID], inspect: matching, stats: "34MiB / 7.75GiB" };
    vi.mocked(run).mockImplementation(async (_cmd, args = []) => {
      calls.push([...args]);
      const ok = (out: string) => ({ code: 0, out, err: "" });
      if (args[0] === "compose") return ok(JSON.stringify(compose));
      if (args[0] === "ps") return ok((args.some((a) => a.startsWith("volume=")) ? world.onVolume : world.service).join("\n"));
      if (args[0] === "inspect") return ok(JSON.stringify([world.inspect]));
      if (args[0] === "stats") return world.stats === null ? { code: 1, out: "", err: "no stats" } : ok(world.stats);
      if (args[0] === "update") return ok("");
      throw new Error(`unexpected docker ${args.join(" ")}`);
    });
  });
  const withInspect = (over: object) => (world.inspect = { ...matching, ...over });

  it("dbDrift runs only read commands and reports no drift for a matching db-prod", async () => {
    expect(await dbDrift(target)).toEqual({ container: ID, fields: [], text: "" });
    expect(calls.length).toBeGreaterThan(2);
    for (const args of calls) {
      const read = args[0] === "inspect" || args[0] === "stats" || args[0] === "ps" || (args[0] === "compose" && args.includes("config") && !args.includes("up"));
      expect(read, args.join(" ")).toBe(true);
    }
  });

  it("lists the fields that differ, live ones first", async () => {
    withInspect({ HostConfig: { ...matching.HostConfig, MemoryReservation: 0, OomScoreAdj: 0 }, Config: { ...matching.Config, StopTimeout: 1 } });
    const d = await dbDrift(target);
    expect(d.fields).toEqual(["memoryReservation", "oomScoreAdj", "stopTimeoutS"]);
    expect(d.text).toMatch(/oomScoreAdj want -900 have 0/);
  });

  it.each([
    ["no container", () => (world.service = []), /no container/],
    ["two containers", () => (world.service = [ID, "b".repeat(64)]), /2 containers/],
    ["not running", () => withInspect({ State: { Running: false, Health: { Status: "healthy" } } }), /not running/],
    ["health starting", () => withInspect({ State: { Running: true, Health: { Status: "starting" } } }), /health "starting"/],
    ["no healthcheck", () => withInspect({ State: { Running: true } }), /health "none"/],
    ["a foreign container on the volume", () => (world.onVolume = [ID, "c".repeat(64)]), /also mounted by/],
    ["the wrong volume", () => withInspect({ Mounts: [{ Type: "volume", Name: "other", Destination: "/x" }] }), /data volume/],
    ["the wrong project", () => withInspect({ Config: { ...matching.Config, Labels: { "com.docker.compose.project": "other" } } }), /project/],
  ])("throws for %s", async (_name, arrange, reason) => {
    arrange();
    await expect(dbDrift(target)).rejects.toThrow(reason);
  });

  it("composeContainer ignores one-off containers", async () => {
    expect(await composeContainer(["-f", "x.yml"], "db-prod")).toBe(ID);
    const ps = calls.find((a) => a[0] === "ps") ?? [];
    const filters = ps.flatMap((a, i) => (ps[i - 1] === "--filter" ? [a] : []));
    expect(filters).toEqual(expect.arrayContaining(["label=com.docker.compose.project=clockify", "label=com.docker.compose.service=db-prod", "label=com.docker.compose.oneoff=False"]));
  });

  describe("applyLiveMemory", () => {
    const live = (over: object = {}) => withInspect({ HostConfig: { Memory: 0, MemorySwap: 0, MemoryReservation: 0, OomScoreAdj: 0 }, ...over });
    const updates = () => calls.filter((a) => a[0] === "update");
    const log = vi.fn();

    it("updates only the memory flags of the one container, and nothing but read commands besides", async () => {
      live();
      expect(await applyLiveMemory(["-f", "x.yml"], "db-test", log)).toMatch(/memory updated live/);
      expect(updates()).toEqual([["update", "--memory", "1610612736", "--memory-swap", "3221225472", "--memory-reservation", "0", ID]]);
      expect(calls.filter((a) => !["update", "inspect", "stats", "ps"].includes(a[0]!) && a[0] !== "compose")).toEqual([]);
    });

    it("skips when the container already uses more than 80 % of the new limit", async () => {
      live();
      world.stats = "1.4GiB / 7.75GiB";
      expect(await applyLiveMemory(["-f", "x.yml"], "db-test", log)).toMatch(/NOT updated/);
      expect(updates()).toEqual([]);
    });

    it("skips when the memory use is unknown (docker stats failed)", async () => {
      live();
      world.stats = null;
      expect(await applyLiveMemory(["-f", "x.yml"], "db-test", log)).toMatch(/memory use unknown/);
      expect(updates()).toEqual([]);
    });

    it("leaves a service as is when compose sets no mem_limit", async () => {
      live({ HostConfig: { Memory: 1000, MemorySwap: 2000, MemoryReservation: 0, OomScoreAdj: 0 } });
      expect(await applyLiveMemory(["-f", "x.yml"], "db-dev", log)).toMatch(/no mem_limit/);
      expect(updates()).toEqual([]);
    });
  });
});
