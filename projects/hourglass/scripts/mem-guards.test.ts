import { describe, expect, it } from "vitest";
import { parseStats, parseVictim, peaks } from "./mem-guards";

describe("parseStats / peaks", () => {
  it("reads docker stats lines and keeps each container's maximum in MiB", () => {
    const a = parseStats("clockify-db-test-1\t180.9MiB / 7.75GiB\nclockify-db-prod-1\t21.07MiB / 7.75GiB\n", "t1");
    const b = parseStats("clockify-db-test-1\t1.2GiB / 1.5GiB\nclockify-db-prod-1\t20MiB / 7.75GiB\n", "t2");
    expect(a).toHaveLength(2);
    expect(Object.fromEntries(peaks([...a, ...b]))).toEqual({ "clockify-db-test-1": 1229, "clockify-db-prod-1": 22 });
  });

  it("skips containers that are starting or stopping", () => {
    expect(parseStats("clockify-app-ci\t-- / --\nwhisper\t453.5MiB / 7.75GiB", "t")).toEqual([{ time: "t", name: "whisper", bytes: 475_529_216 }]);
  });
});

describe("parseVictim", () => {
  it("reads the probe's verdict", () => {
    expect(parseVictim("Killed\nvictim=B\n")).toBe("B");
    expect(parseVictim("victim=A\nKilled\n")).toBe("A");
    expect(parseVictim("docker: Error response from daemon")).toBeNull();
  });
});
