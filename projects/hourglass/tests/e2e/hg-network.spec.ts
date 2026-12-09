import { execFile } from "node:child_process";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { secretForms } from "../../scripts/hg/output";
import { type PortClaim, claimPort } from "../../scripts/lib/ports";

const exec = promisify(execFile);
const PROJECT_ROOT = join(import.meta.dirname, "..", "..");
const STATE = join(PROJECT_ROOT, ".ai-setup", "runs", "hg");
const TOKEN = "tokABCDEF123456";
const PIN = "ab";
const LABELLEDBY_TOKEN = "dplXYZ987654321";
const DESCRIBED_TOKEN = "dscQRS246813579";
const DESCRIPTION_TOKEN = "adsLMN135792468";
const DECOY_TOKEN = "dcyJKL112233445";
/** A known secret: hg loads PERSONA_PASSWORD as one, and this page prints it as plain text. */
const KNOWN_SECRET = `known+/=&${Math.random().toString(36).slice(2, 12)}`;
/** A value already in a non-allowlisted field when the page loads, submitted by the first step of a later call. */
const PREFILLED_TOKEN = "preGHI975318642";
const FILLED_TOKEN = "filTUV864209753";
/** Every shape a secret has leaked through in review, rounds 1 to 4, plus a known env secret in plain page text. */
const PLANTED = { TOKEN, PIN, LABELLEDBY_TOKEN, DESCRIBED_TOKEN, DESCRIPTION_TOKEN, DECOY_TOKEN, KNOWN_SECRET, FILLED_TOKEN, PREFILLED_TOKEN };

type Hit = { method: string; url: string };

/** A server on a preview port (3300-3399) that hg may drive, with pages that try to reach a second "listener" server. */
async function listen(server: Server, ports: number[]): Promise<number> {
  for (const port of ports) {
    const bound = await new Promise<boolean>((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => resolve(true));
    });
    if (bound) return (server.address() as AddressInfo).port;
  }
  throw new Error("no free port");
}

/** A write that takes far longer than the old 300 ms settle, so a false ok is deterministic without load. */
const SLOW_MS = 1500;

/** A page whose Save button runs `send` (a fetch) and prints the outcome in the heading once the server answers. */
const slowSave = (send: string) =>
  `<h1>idle</h1><button onclick="Promise.resolve(${send}).then(r => document.querySelector('h1').textContent = r && r.ok ? 'saved' : 'failed')">Save</button>`;

const html = (body: string) =>
  `<!doctype html><html><head><title>fake</title></head><body><header><span data-testid="workspace-name">Breaker Sandbox</span></header>${body}</body></html>`;

test.describe("desktop: pnpm hg network confinement", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(120_000);
  const listenerHits: Hit[] = [];
  const targetPosts: string[] = [];
  const slowCommits: string[] = [];
  let listener: Server;
  let target: Server;
  let targetUrl: string;
  let targetPort: PortClaim;
  const run = `e2e-net-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

  test.beforeAll(async () => {
    listener = createServer((req, res) => {
      listenerHits.push({ method: req.method ?? "?", url: req.url ?? "?" });
      res.end("stolen");
    });
    listener.on("upgrade", (req, socket) => {
      listenerHits.push({ method: "WS-UPGRADE", url: req.url ?? "?" });
      socket.destroy();
    });
    const listenerPort = await listen(listener, [0]);
    const off = `http://127.0.0.1:${listenerPort}`;
    target = createServer((req: IncomingMessage, res: ServerResponse) => {
      const redirect = (status: number, location: string) => res.writeHead(status, { location }).end();
      const page = (body: string) => res.writeHead(200, { "content-type": "text/html" }).end(html(body));
      const { pathname } = new URL(req.url ?? "/", "http://x");
      if (pathname === "/landing-get") return page("<h1>landed</h1>");
      switch (req.url) {
        case "/":
          return page("<h1>fake target</h1>");
        case "/get-form":
          return page('<form method="get" action="/landing-get"><label>Note <input name="note"></label></form>');
        case "/prefill":
          return page(`<form method="get" action="/landing-get"><label>Code <input name="code" value="${PREFILLED_TOKEN}"></label><button>Send</button></form>`);
        case "/hop":
          return redirect(302, "/redir-off");
        case "/redir-off":
          return redirect(302, `${off}/stolen-via-redirect`);
        case "/off-host":
          return redirect(302, "http://example.invalid/x");
        case "/post":
          return page('<form method="post" action="/redir307"><label>Note <input name="note"></label></form>');
        case "/redir307":
          return redirect(307, `${off}/post-via-307`);
        case "/local":
          return page('<form method="post" action="/local307"><label>Note <input name="note"></label></form>');
        case "/local307":
          return redirect(307, "/landing");
        case "/landing": {
          let body = "";
          req.on("data", (c: Buffer) => (body += c.toString()));
          req.on("end", () => {
            if (req.method === "POST") targetPosts.push(body);
            page("<h1>landed</h1>");
          });
          return;
        }
        case "/slow-write":
          return page(slowSave("fetch('/slow-commit',{method:'POST'})"));
        case "/slow-confirm":
          return page(slowSave("confirm('Remove?')&&fetch('/slow-commit',{method:'POST'})"));
        case "/slow-fail":
          return page(slowSave("fetch('/slow-reject',{method:'POST'})"));
        case "/slow-commit":
          return void setTimeout(() => {
            slowCommits.push(req.url ?? "?");
            res.writeHead(200).end("ok");
          }, SLOW_MS);
        case "/slow-reject":
          return void setTimeout(() => res.writeHead(500).end("no"), SLOW_MS);
        case "/ws":
          return page(`<h1>ws</h1><script>const ws = new WebSocket("ws://127.0.0.1:${listenerPort}/ws"); ws.onerror = () => {};</script>`);
        case "/secret":
          return page(
            `<h1>secret</h1><label for="b">API token</label> <input id="b" value="${TOKEN}" style="width:300px;height:40px"><br>` +
              `<label>PIN <input type="password" value="${PIN}"></label><br>` +
              `<input id="search" type="search" aria-label="Search clients" value="visible-text" style="width:300px;height:40px"><br>` +
              `<div role="group"><span id="field-label-7">Deploy token</span>` +
              `<input id="base-ui-input-7" aria-labelledby="field-label-7" value="${LABELLEDBY_TOKEN}" style="width:300px;height:40px"></div>` +
              `<span id="hint">Deploy token</span><input id="described" aria-describedby="hint" value="${DESCRIBED_TOKEN}"><br>` +
              `<input id="description" aria-description="Deploy token" value="${DESCRIPTION_TOKEN}"><br>` +
              `<input id="decoy" type="password" aria-label="Description" value="${DECOY_TOKEN}"><br>` +
              `<label>Recovery code <input id="recovery"></label><br>` +
              `<input id="allowlisted-secret" type="search" aria-label="Search projects" value="${KNOWN_SECRET.replace(/&/g, "&amp;")}" style="width:300px;height:40px"><br>` +
              `<iframe id="frame" style="width:400px;height:60px" srcdoc="<p style='font-size:24px'>${KNOWN_SECRET.replace(/&/g, "&amp;amp;")}</p>"></iframe><br>` +
              `<p id="leak" style="font-size:24px">Your key: ${KNOWN_SECRET.replace(/&/g, "&amp;")}</p>`,
          );
        default:
          return res.writeHead(404).end();
      }
    });
    targetPort = await claimPort();
    targetUrl = `http://127.0.0.1:${await listen(target, [targetPort.port])}`;
  });

  test.afterAll(async () => {
    rmSync(join(PROJECT_ROOT, ".ai-setup", "runs", "hg", `${run}.json`), { force: true });
    await new Promise((r) => listener.close(r));
    await new Promise((r) => target.close(r));
    await targetPort.release();
  });

  /** Everything hg printed (stdout and stderr) this suite, for the planted-secret check. */
  const printed: string[] = [];

  async function hg(...args: string[]) {
    const env = { ...process.env, HG_URL: targetUrl, HG_RUN: run, PERSONA_PASSWORD: KNOWN_SECRET };
    const out = await exec(process.execPath, ["--import", "tsx", "scripts/hg.ts", ...args], { cwd: PROJECT_ROOT, env }).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      (err: { code: number; stdout: string; stderr: string }) => ({ code: err.code, stdout: err.stdout, stderr: err.stderr }),
    );
    printed.push(out.stdout, out.stderr);
    return { ...out, json: JSON.parse(out.stdout) as Record<string, unknown> & { ok: boolean } };
  }

  test("redirects, 307 POSTs and WebSockets never reach a port or host off the target", async () => {
    const chained = await hg("goto", "/hop");
    expect(chained.json).toMatchObject({ ok: false, blocked: [{ url: expect.stringContaining("/stolen-via-redirect"), reason: "off target" }] });

    const offHost = await hg("goto", "/off-host");
    expect(offHost.json).toMatchObject({ ok: false, blocked: [{ url: "http://example.invalid/x" }] });

    const post = await hg("goto", "/post", "--then", "fill", "--label", "Note", "--value", "hi", "--submit");
    expect(post.json).toMatchObject({ steps: [{ ok: true }, { blocked: [{ method: "POST", reason: "off target" }] }] });

    const ws = await hg("goto", "/ws");
    expect(ws.json).toMatchObject({ blocked: [{ method: "WEBSOCKET", reason: "off target" }] });

    expect(listenerHits).toEqual([]);
  });

  test("same-origin redirects still work, including a 307 POST with its body", async () => {
    const out = await hg("goto", "/local", "--then", "fill", "--label", "Note", "--value", "kept", "--submit");
    expect(out.json).toMatchObject({ ok: true, steps: [{}, { url: `${targetUrl}/landing` }] });
    expect(targetPosts).toContain("note=kept");
  });

  test("desktop: a step reports ok only after its write has landed", async () => {
    const before = slowCommits.length;
    const out = await hg("goto", "/slow-write", "--then", "click", "--role", "button", "--name", "Save");
    expect(out.json.ok).toBe(true);
    expect(slowCommits.length - before).toBe(1);
    expect(out.json).toMatchObject({ steps: [{}, { writes: [{ method: "POST", path: "/slow-commit", status: 200 }] }] });
  });

  test("desktop: confirm then snapshot sees the confirmed write", async () => {
    const out = await hg("goto", "/slow-confirm", "--then", "click", "--role", "button", "--name", "Save", "--then", "confirm", "--then", "snapshot", "--aria");
    expect(out.json.ok).toBe(true);
    const aria = String((out.json.steps as { aria?: string }[])[3].aria);
    expect(aria).toContain("saved");
  });

  test("desktop: a write the server rejects makes the step fail", async () => {
    const out = await hg("goto", "/slow-fail", "--then", "click", "--role", "button", "--name", "Save");
    expect(out.code).toBe(1);
    expect(out.json).toMatchObject({ ok: false, steps: [{ ok: true }, { ok: false, error: "write failed: POST /slow-reject → 500", writes: [{ method: "POST", path: "/slow-reject", status: 500 }] }] });
  });

  test("planted secrets: no leaked shape, in any encoding, reaches stdout, stderr, url, a snapshot file or the session files", async ({}, testInfo) => {
    const file = testInfo.outputPath("planted.aria.yml");
    const out = await hg(
      "goto", "/secret",
      "--then", "fill", "--label", "Recovery code", "--value", FILLED_TOKEN,
      "--then", "snapshot", "--aria",
      "--then", "snapshot", "--aria", "--path", file,
      "--then", "screenshot", "--path", testInfo.outputPath("planted.png"),
      "--then", "click", "--text", `Your key: ${KNOWN_SECRET}`,
    );
    expect(out.json.ok).toBe(true);
    const stateAfter = () => readdirSync(STATE).filter((f) => f.startsWith(run)).map((f) => readFileSync(join(STATE, f), "utf8"));
    const written = [readFileSync(file, "utf8"), ...stateAfter()];

    // A known secret with +/=& typed into a GET form: the browser puts it in the URL percent-encoded.
    const typed = await hg("goto", "/get-form", "--then", "fill", "--label", "Note", "--value", KNOWN_SECRET, "--submit");
    expect(typed.json).toMatchObject({ ok: true, steps: [{}, { url: `${targetUrl}/landing-get?note=***` }] });
    written.push(...stateAfter());
    // A prefilled field submitted by the first step of a call.
    await hg("goto", "/prefill");
    const sent = await hg("click", "--role", "button", "--name", "Send");
    expect(sent.json).toMatchObject({ ok: true, url: `${targetUrl}/landing-get?code=***` });
    written.push(...stateAfter());

    for (const [shape, secret] of Object.entries(PLANTED)) {
      for (const form of secret.length < 4 ? [secret] : secretForms(secret)) {
        const where = [...printed, ...written].findIndex((text) => (secret.length < 4 ? new RegExp(`: ${secret}$`, "m").test(text) : text.includes(form)));
        expect(where, `${shape} leaked as ${JSON.stringify(form === secret ? "raw" : form.replace(/[A-Za-z0-9]/g, "x"))}`).toBe(-1);
      }
    }
    expect(readFileSync(file, "utf8")).toContain('searchbox "Search clients": visible-text');
  });

  test("default-deny: masks every field value however it is named, scrubs known secrets in page text, and prints allowlisted fields", async ({ page }, testInfo) => {
    const snapshot = await hg("goto", "/secret", "--then", "snapshot", "--aria");
    for (const secret of [TOKEN, LABELLEDBY_TOKEN, DESCRIBED_TOKEN, DESCRIPTION_TOKEN, DECOY_TOKEN, KNOWN_SECRET]) expect(snapshot.stdout).not.toContain(secret);
    const aria = String((snapshot.json.steps as { aria?: string }[])[1].aria);
    expect(aria).toContain('textbox "API token": ***');
    expect(aria).toContain('textbox "Deploy token": ***');
    expect(aria).toContain('textbox "Description": ***');
    expect(aria).toContain("Your key: ***");
    expect(aria).not.toMatch(new RegExp(`: ${PIN}$`, "m"));
    expect(aria).toContain('searchbox "Search clients": visible-text');

    const path = testInfo.outputPath("secret.png");
    const shot = await hg("screenshot", "--path", path);
    expect(shot.json).toMatchObject({ ok: true, masked: 10, maskedText: 1 });

    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto(`${targetUrl}/secret`);
    const box = (await page.locator("#b").boundingBox())!;
    const search = (await page.locator("#search").boundingBox())!;
    const labelled = (await page.locator("#base-ui-input-7").boundingBox())!;
    const png = `data:image/png;base64,${readFileSync(path).toString("base64")}`;
    const described = (await page.locator("#described").boundingBox())!;
    const allowlisted = (await page.locator("#allowlisted-secret").boundingBox())!;
    const frame = (await page.locator("#frame").boundingBox())!;
    const leak = (await page.getByText(KNOWN_SECRET).boundingBox())!;
    const [tokenPixel, searchPixel, labelledPixel, describedPixel, leakPixel, allowlistedPixel, framePixel] = await page.evaluate(
      async ({ src, points }) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        return points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3)));
      },
      { src: png, points: [[box.x + box.width / 2, box.y + box.height / 2], [search.x + 4, search.y + search.height / 2], [labelled.x + labelled.width / 2, labelled.y + labelled.height / 2], [described.x + described.width / 2, described.y + described.height / 2], [leak.x + leak.width / 2, leak.y + leak.height / 2], [allowlisted.x + allowlisted.width / 2, allowlisted.y + allowlisted.height / 2], [frame.x + frame.width / 2, frame.y + frame.height / 2]] },
    );
    expect(tokenPixel).toEqual([255, 0, 255]);
    // Screenshots have no allowlist: an allowlisted field is masked too, and so is every iframe.
    expect(searchPixel).toEqual([255, 0, 255]);
    expect(allowlistedPixel).toEqual([255, 0, 255]);
    expect(framePixel).toEqual([255, 0, 255]);
    expect(labelledPixel).toEqual([255, 0, 255]);
    expect(describedPixel).toEqual([255, 0, 255]);
    expect(leakPixel).toEqual([255, 0, 255]);
  });
});
