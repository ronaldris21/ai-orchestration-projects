import { describe, expect, it } from "vitest";
import { logProblems, logStats } from "./force-error";

const good = [
  JSON.stringify({ evt: "request_error", routeType: "action", digest: "111", userId: "u", workspaceId: "w" }),
  JSON.stringify({ evt: "request_error", routeType: "render", digest: "222", userId: "u", workspaceId: "w" }),
].join("\n");
const o = { renderDigest: "222", canaries: ["CANARY-text"] };

describe("logProblems", () => {
  it("passes one JSON line per error with the render digest in exactly one", () => {
    expect(logProblems(good, o)).toEqual([]);
  });

  it("(a) flags a line that is not JSON", () => {
    expect(logProblems(`${good}\n⨯ Error: boom`, o)).toEqual([expect.stringContaining("(a) 1 of 3")]);
  });

  it("(b) flags a missing boundary digest, a digest in two lines, a non-render line and null IDs", () => {
    expect(logProblems(good, { ...o, renderDigest: null })).toEqual([expect.stringContaining("(b) the error boundary showed no digest")]);
    const twice = `${good}\n${JSON.stringify({ evt: "console", msg: "222" })}`;
    expect(logProblems(twice, o).join()).toContain("(b) the render digest is in 2 lines");
    expect(logProblems(good, { ...o, renderDigest: "111" }).join()).toContain("not a render request_error");
    const noIds = good.replaceAll('"userId":"u"', '"userId":null');
    expect(logProblems(noIds, o).join()).toContain("no userId or workspaceId");
  });

  it("(c) flags a run with no action line", () => {
    const render = good.split("\n")[1]!;
    expect(logProblems(render, o)).toEqual([expect.stringContaining("(c)")]);
  });

  it("(d) flags a digest that appears in two lines", () => {
    const dup = `${good}\n${JSON.stringify({ evt: "request_error", routeType: "action", digest: "111", userId: "u", workspaceId: "w" })}`;
    expect(logProblems(dup, o)).toEqual([expect.stringContaining("(d) digest 111 appears in 2 lines")]);
  });

  it("(e) flags a canary and (f) raw database text", () => {
    const leak = `${good}\n${JSON.stringify({ evt: "console", msg: "Failed query: insert params: CANARY-text" })}`;
    const got = logProblems(leak, o).join("\n");
    expect(got).toContain("(e) 1 canary");
    expect(got).toContain("(f) 1 line");
    expect(got).not.toContain("CANARY-text");
  });
});

describe("logStats", () => {
  it("counts digest lines, action lines, canaries and raw lines", () => {
    expect(logStats(good, o)).toEqual({ digestLines: 1, actionLines: 1, canaries: 0, rawLines: 0 });
  });
});
