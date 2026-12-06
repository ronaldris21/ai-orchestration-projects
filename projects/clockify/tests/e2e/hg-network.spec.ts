import { execFile } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";

const exec = promisify(execFile);
const PROJECT_ROOT = join(import.meta.dirname, "..", "..");
const TOKEN = "tokABCDEF123456";
const PIN = "ab";
const LABELLEDBY_TOKEN = "dplXYZ987654321";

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

function previewPorts(): number[] {
  const start = Math.floor(Math.random() * 100);
  return Array.from({ length: 100 }, (_, i) => 3300 + ((start + i) % 100));
}

const html = (body: string) =>
  `<!doctype html><html><head><title>fake</title></head><body><header><span data-testid="workspace-name">Breaker Sandbox</span></header>${body}</body></html>`;

test.describe("desktop: pnpm hg network confinement", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(120_000);
  const listenerHits: Hit[] = [];
  const targetPosts: string[] = [];
  let listener: Server;
  let target: Server;
  let targetUrl: string;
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
      switch (req.url) {
        case "/":
          return page("<h1>fake target</h1>");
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
        case "/ws":
          return page(`<h1>ws</h1><script>const ws = new WebSocket("ws://127.0.0.1:${listenerPort}/ws"); ws.onerror = () => {};</script>`);
        case "/secret":
          return page(
            `<h1>secret</h1><label for="b">API token</label> <input id="b" value="${TOKEN}" style="width:300px;height:40px"><br>` +
              `<label>PIN <input type="password" value="${PIN}"></label><br><label>Search <input value="visible-text"></label><br>` +
              `<div role="group"><span id="field-label-7">Deploy token</span>` +
              `<input id="base-ui-input-7" aria-labelledby="field-label-7" value="${LABELLEDBY_TOKEN}" style="width:300px;height:40px"></div>`,
          );
        default:
          return res.writeHead(404).end();
      }
    });
    targetUrl = `http://127.0.0.1:${await listen(target, previewPorts())}`;
  });

  test.afterAll(async () => {
    rmSync(join(PROJECT_ROOT, ".ai-setup", "runs", "hg", `${run}.json`), { force: true });
    await new Promise((r) => listener.close(r));
    await new Promise((r) => target.close(r));
  });

  async function hg(...args: string[]) {
    const env = { ...process.env, HG_URL: targetUrl, HG_RUN: run };
    const out = await exec(process.execPath, ["--import", "tsx", "scripts/hg.ts", ...args], { cwd: PROJECT_ROOT, env }).then(
      ({ stdout }) => ({ code: 0, stdout }),
      (err: { code: number; stdout: string }) => ({ code: err.code, stdout: err.stdout }),
    );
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

  test("masks a label-only API token, an aria-labelledby (Base UI style) token and a short password in snapshots and screenshots", async ({ page }, testInfo) => {
    const snapshot = await hg("goto", "/secret", "--then", "snapshot", "--aria");
    expect(snapshot.stdout).not.toContain(TOKEN);
    expect(snapshot.stdout).not.toContain(LABELLEDBY_TOKEN);
    const aria = String((snapshot.json.steps as { aria?: string }[])[1].aria);
    expect(aria).toContain('textbox "API token": ***');
    expect(aria).toContain('textbox "Deploy token": ***');
    expect(aria).not.toMatch(new RegExp(`: ${PIN}$`, "m"));
    expect(aria).toContain("visible-text");

    const path = testInfo.outputPath("secret.png");
    const shot = await hg("screenshot", "--path", path);
    expect(shot.json).toMatchObject({ ok: true, masked: 3 });

    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto(`${targetUrl}/secret`);
    const box = (await page.locator("#b").boundingBox())!;
    const search = (await page.getByLabel("Search").boundingBox())!;
    const labelled = (await page.locator("#base-ui-input-7").boundingBox())!;
    const png = `data:image/png;base64,${readFileSync(path).toString("base64")}`;
    const [tokenPixel, searchPixel, labelledPixel] = await page.evaluate(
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
      { src: png, points: [[box.x + box.width / 2, box.y + box.height / 2], [search.x + 4, search.y + search.height / 2], [labelled.x + labelled.width / 2, labelled.y + labelled.height / 2]] },
    );
    expect(tokenPixel).toEqual([255, 0, 255]);
    expect(searchPixel).not.toEqual([255, 0, 255]);
    expect(labelledPixel).toEqual([255, 0, 255]);
  });
});
