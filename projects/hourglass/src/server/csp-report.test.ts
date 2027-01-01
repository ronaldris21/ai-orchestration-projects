import { describe, expect, it } from "vitest";
import { createReportState, isProbe, MAX_REPORT_BYTES, parseCspReport, pathTemplate, readBounded, readBoundedBytes, receiveCspReport, type ReportDeps } from "./csp-report";

const APP = { version: "abc123", env: "test" };
const T0 = Date.parse("2026-12-10T10:00:00.000Z");

function rig(startAt = T0) {
  const lines: Record<string, unknown>[] = [];
  let at = startAt;
  const deps: ReportDeps = { write: (line) => lines.push(JSON.parse(line)), now: () => new Date(at), app: APP, state: createReportState() };
  return { lines, deps, advance: (ms: number) => void (at += ms) };
}

const report = (fields: Record<string, string>) => JSON.stringify({ "csp-report": { "document-uri": "https://app.test/tracker", ...fields } });
const INLINE = { "effective-directive": "script-src-elem", "blocked-uri": "inline", disposition: "enforce", "source-file": "https://app.test/tracker" };

function post(body: string | ReadableStream<Uint8Array>, headers: Record<string, string> = { "content-type": "application/csp-report" }) {
  const init: RequestInit & { duplex?: "half" } = { method: "POST", headers, body };
  if (typeof body !== "string") init.duplex = "half";
  return new Request("https://app.test/api/csp-report", init);
}

describe("receiveCspReport: status codes", () => {
  it("answers 204 for a Chrome-shaped report and writes one line", async () => {
    const { deps, lines } = rig();
    const res = await receiveCspReport(post(report(INLINE)), deps);
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ evt: "csp_violation", directive: "script-src-elem", disposition: "enforce", blocked: "inline", source: "self", path: "/tracker", dropped: 0, droppedGlobal: 0, app: APP });
  });

  it("accepts application/json", async () => {
    const { deps } = rig();
    expect((await receiveCspReport(post(report(INLINE), { "content-type": "application/json; charset=utf-8" }), deps)).status).toBe(204);
  });

  it("415 for any other content type", async () => {
    const { deps, lines } = rig();
    expect((await receiveCspReport(post(report(INLINE), { "content-type": "text/plain" }), deps)).status).toBe(415);
    expect(lines).toHaveLength(0);
  });

  it("413 for a content-length of 8193", async () => {
    const { deps, lines } = rig();
    const res = await receiveCspReport(post(report(INLINE), { "content-type": "application/csp-report", "content-length": String(MAX_REPORT_BYTES + 1) }), deps);
    expect(res.status).toBe(413);
    expect(lines).toHaveLength(0);
  });

  it("400 for bad JSON and for JSON that is not a report", async () => {
    const { deps, lines } = rig();
    for (const body of ["{nope", "[]", "null", JSON.stringify({ other: 1 }), JSON.stringify({ "csp-report": { "blocked-uri": "inline" } }), JSON.stringify({ "csp-report": { "document-uri": "not a url" } })]) {
      expect((await receiveCspReport(post(body), deps)).status).toBe(400);
    }
    expect(lines).toHaveLength(0);
  });

  it("a chunked 1 MB body with no content-length is 413, and the stream is cancelled after at most 8 KiB plus one chunk", async () => {
    const chunk = new Uint8Array(1024).fill(120);
    let pulled = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 1024) return controller.close();
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const { deps, lines } = rig();
    const res = await receiveCspReport(post(stream), deps);
    expect(res.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(pulled * chunk.length).toBeLessThanOrEqual(MAX_REPORT_BYTES + 2 * chunk.length);
    expect(lines).toHaveLength(0);
  });
});

describe("readBounded", () => {
  it("returns the whole body up to the limit and null past it", async () => {
    const stream = (s: string) => new Response(s).body;
    expect(await readBounded(stream("abc"), 3)).toBe("abc");
    expect(await readBounded(stream("abcd"), 3)).toBeNull();
    expect(await readBounded(null, 3)).toBe("");
  });

  it("keeps bytes as they came, also when they are no text", async () => {
    const bytes = new Uint8Array([0xff, 0x00, 0xfe]);
    expect(Buffer.from((await readBoundedBytes(new Response(bytes).body, 3))!).equals(bytes)).toBe(true);
    expect(await readBoundedBytes(new Response(bytes).body, 2)).toBeNull();
    expect(await readBoundedBytes(null, 2)).toHaveLength(0);
  });
});

describe("pathTemplate", () => {
  it.each([
    ["/invite/abc", "/invite/*"],
    ["/", "/"],
    ["/Bad%20Seg/x", "/?/*"],
    ["/tracker", "/tracker"],
    ["/tracker/", "/tracker"],
    ["/a/b/c/d", "/a/*"],
    ["/__csp_probe-0a1b2c3d", "/__csp_probe-0a1b2c3d"],
  ])("%s -> %s", (input, out) => expect(pathTemplate(input)).toBe(out));
});

describe("parseCspReport: classification", () => {
  const parse = (fields: Record<string, string>) => parseCspReport(report({ "effective-directive": "script-src-elem", disposition: "report", ...fields }));

  it("maps blocked-uri to a class", () => {
    expect(parse({ "blocked-uri": "inline" })?.blocked).toBe("inline");
    expect(parse({ "blocked-uri": "eval" })?.blocked).toBe("eval");
    expect(parse({ "blocked-uri": "wasm-eval" })?.blocked).toBe("eval");
    expect(parse({ "blocked-uri": "data" })?.blocked).toBe("data");
    expect(parse({ "blocked-uri": "blob" })?.blocked).toBe("blob");
    expect(parse({ "blocked-uri": "" })?.blocked).toBe("none");
    expect(parse({})?.blocked).toBe("none");
    expect(parse({ "blocked-uri": "chrome-extension://abcdef/content.js" })?.blocked).toBe("extension");
    expect(parse({ "blocked-uri": "moz-extension://abcdef/content.js" })?.blocked).toBe("extension");
    expect(parse({ "blocked-uri": "safari-web-extension://abcdef/content.js" })?.blocked).toBe("extension");
    expect(parse({ "blocked-uri": "https://app.test/_next/static/a.js" })).toMatchObject({ blocked: "self", host: null });
    expect(parse({ "blocked-uri": "https://cdn.example.com/x.js" })).toMatchObject({ blocked: "other-origin", host: "cdn.example.com" });
    expect(parse({ "blocked-uri": "https://cdn.example.com:8443/x.js" })).toMatchObject({ host: "cdn.example.com:8443" });
    expect(parse({ "blocked-uri": "ftp://x/y" })?.blocked).toBe("other");
  });

  it("an inherited Object property name is not a class", () => {
    for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
      expect(parse({ "blocked-uri": name, "source-file": name })).toMatchObject({ blocked: "other", source: "other" });
    }
  });

  it("classifies source-file the same way and never keeps the URL", () => {
    expect(parse({ "blocked-uri": "inline", "source-file": "chrome-extension://abcdef/c.js" })).toMatchObject({ blocked: "inline", source: "extension" });
    expect(parse({ "blocked-uri": "inline" })?.source).toBe("none");
  });

  it("reads the directive from effective-directive, falls back to violated-directive's first word, else other", () => {
    expect(parseCspReport(report({ "violated-directive": "script-src-elem 'self' 'nonce-x'", "blocked-uri": "inline" }))?.directive).toBe("script-src-elem");
    expect(parseCspReport(report({ "effective-directive": "Not A Directive!", "blocked-uri": "inline" }))?.directive).toBe("other");
  });

  it("disposition is enforce, report or unknown", () => {
    expect(parse({ disposition: "enforce" })?.disposition).toBe("enforce");
    expect(parse({ disposition: "weird" })?.disposition).toBe("unknown");
  });

  it("drops a host that fails the host pattern", () => {
    expect(parse({ "blocked-uri": "https://x.example.com@evil.test/a" })?.host).toBe("evil.test");
    expect(parse({ "blocked-uri": "https://[::1]/a" })).toMatchObject({ blocked: "other-origin", host: null });
  });

  it("turns the page URL into a template", () => {
    const v = parseCspReport(JSON.stringify({ "csp-report": { "document-uri": "https://app.test/invite/SECRETTOKEN?x=CANARY#frag", "blocked-uri": "inline" } }));
    expect(v?.path).toBe("/invite/*");
  });
});

describe("isProbe", () => {
  it("is a path whose first segment starts with __csp_probe-", () => {
    const base = parseCspReport(report({ "blocked-uri": "inline" }))!;
    expect(isProbe({ ...base, path: "/__csp_probe-0a1b2c3d" })).toBe(true);
    expect(isProbe({ ...base, path: "/tracker" })).toBe(false);
  });
});

describe("receiveCspReport: limits", () => {
  const send = (deps: ReportDeps, fields: Record<string, string>, doc = "https://app.test/tracker") =>
    receiveCspReport(post(JSON.stringify({ "csp-report": { "document-uri": doc, ...fields } })), deps);

  it("R1 regression: extension noise, then a first-party report on the same page and directive: both are written", async () => {
    const { deps, lines } = rig();
    await send(deps, { ...INLINE, "source-file": "chrome-extension://abcdef/c.js" });
    await send(deps, INLINE);
    expect(lines.map((l) => l.source)).toEqual(["extension", "self"]);
  });

  it("per key: a repeat within a minute is not written and the key's next line says dropped: 1, while another key says 0", async () => {
    const { deps, lines, advance } = rig();
    await send(deps, INLINE);
    await send(deps, INLINE);
    expect(lines).toHaveLength(1);
    await send(deps, { ...INLINE, "blocked-uri": "eval" });
    expect(lines[1]).toMatchObject({ blocked: "eval", dropped: 0 });
    advance(61_000);
    await send(deps, INLINE);
    expect(lines[2]).toMatchObject({ blocked: "inline", dropped: 1 });
    advance(61_000);
    await send(deps, INLINE);
    expect(lines[3]).toMatchObject({ dropped: 0 });
  });

  it("global: the 21st distinct tuple in a minute is not written and droppedGlobal becomes 1, and stays 1 on later lines, a probe's included", async () => {
    const { deps, lines, advance } = rig();
    for (const letter of "abcdefghijklmnopqrstu") await send(deps, INLINE, `https://app.test/${letter}`);
    expect(lines).toHaveLength(20);
    expect(lines.every((l) => l.droppedGlobal === 0)).toBe(true);
    expect(deps.state.droppedGlobal.n).toBe(1);
    advance(61_000);
    await send(deps, INLINE, "https://app.test/after");
    expect(lines[20]).toMatchObject({ path: "/after", droppedGlobal: 1 });
    await send(deps, INLINE, "https://app.test/__csp_probe-0a1b2c3d");
    expect(lines[21]).toMatchObject({ path: "/__csp_probe-0a1b2c3d", droppedGlobal: 1 });
  });

  it("probes: 2 a minute are written even after the global cap is spent; the 3rd is dropped without touching droppedGlobal", async () => {
    const { deps, lines } = rig();
    const letters = "abcdefghijklmnopqrstuvwxyz";
    for (let i = 0; i < 20; i++) await send(deps, INLINE, `https://app.test/${letters[i]}`);
    for (const id of ["00000001", "00000002", "00000003"]) await send(deps, { ...INLINE, "blocked-uri": "inline" }, `https://app.test/__csp_probe-${id}`);
    const probes = lines.filter((l) => String(l.path).startsWith("/__csp_probe-"));
    expect(probes.map((l) => l.path)).toEqual(["/__csp_probe-00000001", "/__csp_probe-00000002"]);
    expect(deps.state.droppedGlobal.n).toBe(0);
  });
});
