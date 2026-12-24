import { describe, expect, it } from "vitest";
import { coverage, type SoakSnapshot, summarize } from "./csp-soak";

const META = { env: "production", container: "c0ffee000001", image: "hourglass:abc123def456", startedAt: "2026-12-10T00:00:00.000Z" } as const;
const PROBE = "/__csp_probe-0a1b2c3d";

type Fields = { directive?: string; disposition?: string; blocked?: string; host?: string | null; path?: string; source?: string; dropped?: number; droppedGlobal?: number };

function line(at: string, f: Fields = {}): string {
  const body = { level: "warn", evt: "csp_violation", time: at, directive: "script-src-elem", disposition: "report", blocked: "inline", host: null, path: "/tracker", source: "self", dropped: 0, droppedGlobal: 0, app: { version: "abc", env: "production" }, ...f };
  return `${at} ${JSON.stringify(body)}`;
}

const snap = (over: Partial<SoakSnapshot>): SoakSnapshot => ({
  ...META,
  from: "2026-12-10T00:00:00.000Z",
  until: "2026-12-10T23:59:00.000Z",
  firstParty: [],
  noise: [],
  droppedGlobal: 0,
  probe: "ok",
  ...over,
});

describe("summarize", () => {
  it("splits first-party, noise and probe lines, and ignores non-JSON lines for the groups", () => {
    const lines = [
      "2026-12-10T00:00:01.000Z listening on :3000",
      line("2026-12-10T01:00:00.000Z", { blocked: "inline", source: "self", path: "/tracker" }),
      line("2026-12-10T01:00:05.000Z", { blocked: "inline", source: "extension", path: "/tracker" }),
      line("2026-12-10T01:00:09.000Z", { blocked: "extension", source: "none", path: "/team" }),
      line("2026-12-10T02:00:00.000Z", { blocked: "inline", source: "self", path: "/tracker", dropped: 2 }),
      line("2026-12-10T03:00:00.000Z", { path: PROBE }),
      '2026-12-10T03:00:01.000Z {"level":"error","evt":"request_error"}',
      "2026-12-10T03:00:02.000Z {not json",
    ];
    const s = summarize(lines, META, PROBE);
    expect(s.firstParty).toHaveLength(1);
    expect(s.firstParty[0]).toMatchObject({ blocked: "inline", source: "self", path: "/tracker", lines: 2, dropped: 2 });
    expect(s.noise.map((g) => `${g.blocked}/${g.source}`).sort()).toEqual(["extension/none", "inline/extension"]);
    expect(s.probe).toBe("ok");
  });

  it("only the exact probePath counts as the probe: an older /__csp_probe-<other> line leaves probe missing and is not first-party", () => {
    const s = summarize([line("2026-12-10T01:00:00.000Z", { path: "/__csp_probe-ffffffff" })], META, PROBE);
    expect(s.probe).toBe("missing");
    expect(s.firstParty).toEqual([]);
  });

  it("probe is not-run without a probePath", () => {
    expect(summarize([line("2026-12-10T01:00:00.000Z")], META, null).probe).toBe("not-run");
  });

  it("from is the first retained line's timestamp, not startedAt: lines starting 3 h after startedAt give 3 h less coverage", () => {
    const full = summarize([line("2026-12-10T00:00:00.000Z"), line("2026-12-10T10:00:00.000Z")], META, null);
    const rotated = summarize([line("2026-12-10T03:00:00.000Z"), line("2026-12-10T10:00:00.000Z")], META, null);
    expect(coverage([full]).hours - coverage([rotated]).hours).toBe(3);
    expect(rotated.from).toBe("2026-12-10T03:00:00.000Z");
    expect(rotated.until).toBe("2026-12-10T10:00:00.000Z");
  });

  it("droppedGlobal is the largest cumulative value seen, probe lines included", () => {
    const s = summarize([line("2026-12-10T01:00:00.000Z", { droppedGlobal: 1 }), line("2026-12-10T02:00:00.000Z", { droppedGlobal: 3 }), line("2026-12-10T03:00:00.000Z", { path: PROBE, droppedGlobal: 3 })], META, PROBE);
    expect(s.droppedGlobal).toBe(3);
  });

  it("an empty log covers nothing", () => {
    const s = summarize([], META, null);
    expect(s.from).toBe(META.startedAt);
    expect(coverage([s]).hours).toBe(0);
  });
});

describe("coverage", () => {
  it("sums the hours of each container and counts first-party lines", () => {
    const a = snap({ container: "a", from: "2026-12-10T00:00:00.000Z", until: "2026-12-10T12:00:00.000Z" });
    const b = snap({ container: "b", from: "2026-12-10T12:00:00.000Z", until: "2026-12-11T12:00:00.000Z" });
    expect(coverage([a, b])).toEqual({ hours: 36, firstParty: 0, droppedGlobal: 0, unprobed: 0, clean: true });
  });

  it("a snapshot with droppedGlobal 1 and no first-party lines is not clean", () => {
    const c = coverage([snap({ droppedGlobal: 1 })]);
    expect(c.firstParty).toBe(0);
    expect(c.droppedGlobal).toBe(1);
    expect(c.clean).toBe(false);
  });

  it("first-party lines make it not clean", () => {
    const group = { directive: "script-src-elem", disposition: "report", blocked: "inline", host: null, path: "/tracker", source: "self", lines: 2, dropped: 0 };
    expect(coverage([snap({ firstParty: [group] })])).toMatchObject({ firstParty: 2, clean: false });
  });

  it("deduplicates by container (the later snapshot wins) and counts unprobed snapshots", () => {
    const early = snap({ container: "a", until: "2026-12-10T06:00:00.000Z", probe: "not-run" });
    const late = snap({ container: "a", until: "2026-12-10T12:00:00.000Z", probe: "ok" });
    expect(coverage([early, late])).toMatchObject({ hours: 12, unprobed: 0, clean: true });
    const missing = snap({ container: "b", probe: "missing" });
    expect(coverage([late, missing])).toMatchObject({ unprobed: 1, clean: false });
    expect(coverage([snap({ container: "c", probe: "not-run" })]).clean).toBe(false);
  });
});
