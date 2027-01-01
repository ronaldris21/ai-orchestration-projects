import "server-only";
import { z } from "zod";
import { CSP_PROBE_PREFIX } from "@/lib/csp";
import { type AppInfo, type BlockedClass, type CspViolation, cspViolationKey, cspViolationLine } from "@/lib/error-log";
import { createLimiter, type Limiter, MAX_ENTRIES } from "./rate-limit";
// The collector behind `report-uri /api/csp-report` (CLK-168). It logs one allow-listed JSON line per violation tuple
// and stores nothing. See docs/operations.md, "Script CSP".

export const MAX_REPORT_BYTES = 8192;
const SEGMENT = /^[a-z_][a-z0-9_-]{0,31}$/;
const DIRECTIVE = /^[a-z-]{1,40}$/;
const HOST = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/;
const EXTENSION_SCHEMES = new Set(["chrome-extension:", "moz-extension:", "safari-extension:", "safari-web-extension:"]);
const KEYWORD_CLASS: Readonly<Record<string, BlockedClass>> = { inline: "inline", eval: "eval", "wasm-eval": "eval", data: "data", blob: "blob", "": "none" };

/** First path segment kept if it looks like a route name, else "?"; any deeper segments become "/*". "/" stays "/". */
export function pathTemplate(pathname: string): string {
  const [first, ...rest] = pathname.split("/").filter(Boolean);
  if (first === undefined) return "/";
  return `/${SEGMENT.test(first) ? first : "?"}${rest.length ? "/*" : ""}`;
}

const reportSchema = z.object({
  "csp-report": z.object({
    "document-uri": z.string().max(2048),
    "effective-directive": z.string().max(100).optional(),
    "violated-directive": z.string().max(200).optional(),
    disposition: z.string().max(20).optional(),
    "blocked-uri": z.string().max(2048).optional(),
    "source-file": z.string().max(2048).optional(),
  }),
});

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function urlClass(url: URL, origin: string): { cls: BlockedClass; host: string | null } {
  if (EXTENSION_SCHEMES.has(url.protocol)) return { cls: "extension", host: null };
  if (url.protocol === "data:") return { cls: "data", host: null };
  if (url.protocol === "blob:") return { cls: "blob", host: null };
  if (url.protocol !== "http:" && url.protocol !== "https:") return { cls: "other", host: null };
  if (url.origin === origin) return { cls: "self", host: null };
  return { cls: "other-origin", host: HOST.test(url.host) ? url.host : null };
}

function classify(raw: string | undefined, origin: string): { cls: BlockedClass; host: string | null } {
  const value = (raw ?? "").trim().toLowerCase();
  const keyword = Object.hasOwn(KEYWORD_CLASS, value) ? KEYWORD_CLASS[value] : undefined;
  if (keyword) return { cls: keyword, host: null };
  const url = parseUrl(value);
  return url ? urlClass(url, origin) : { cls: "other", host: null };
}

function directiveOf(r: z.infer<typeof reportSchema>["csp-report"]): string {
  const name = r["effective-directive"] ?? r["violated-directive"]?.split(/\s+/)[0] ?? "";
  return DIRECTIVE.test(name) ? name : "other";
}

/** Null when `body` isn't a `{"csp-report": {...}}` object with a parseable http(s) page URL. Fields not read here are dropped. */
export function parseCspReport(body: string): CspViolation | null {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }
  const parsed = reportSchema.safeParse(json);
  if (!parsed.success) return null;
  const r = parsed.data["csp-report"];
  const page = parseUrl(r["document-uri"]);
  if (!page || (page.protocol !== "http:" && page.protocol !== "https:")) return null;
  const blocked = classify(r["blocked-uri"], page.origin);
  const source = classify(r["source-file"], page.origin);
  return {
    directive: directiveOf(r),
    disposition: r.disposition === "enforce" || r.disposition === "report" ? r.disposition : "unknown",
    blocked: blocked.cls,
    host: blocked.host ?? source.host,
    path: pathTemplate(page.pathname),
    source: source.cls,
  };
}

/** Reads the stream chunk by chunk and cancels it once more than `max` bytes have arrived; null then. */
export async function readBoundedBytes(body: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array | null> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function readBounded(body: ReadableStream<Uint8Array> | null, max: number): Promise<string | null> {
  const bytes = await readBoundedBytes(body, max);
  return bytes && new TextDecoder().decode(bytes);
}

/** First path segment starts with "__csp_probe-" (`pnpm csp:report --probe`'s positive control). */
export function isProbe(v: CspViolation): boolean {
  return v.path.startsWith(CSP_PROBE_PREFIX);
}

export type ReportState = { perKey: Limiter; global: Limiter; probes: Limiter; dropped: Map<string, number>; droppedGlobal: { n: number } };
export type ReportDeps = { write: (line: string) => void; now: () => Date; app: AppInfo; state: ReportState };

const WINDOW_MS = 60_000;
const ONE_KEY = "all";

export const createReportState = (): ReportState => ({
  perKey: createLimiter({ max: 1, windowMs: WINDOW_MS }),
  global: createLimiter({ max: 20, windowMs: WINDOW_MS }),
  probes: createLimiter({ max: 2, windowMs: WINDOW_MS }),
  dropped: new Map(),
  droppedGlobal: { n: 0 },
});
const moduleState = createReportState();

const defaults = (): ReportDeps => ({
  write: (line) => void process.stderr.write(`${line}\n`),
  now: () => new Date(),
  app: { version: process.env.APP_VERSION ?? "unknown", env: process.env.APP_ENV ?? "unknown" },
  state: moduleState,
});

function addDropped(dropped: Map<string, number>, key: string) {
  const next = (dropped.get(key) ?? 0) + 1;
  dropped.delete(key);
  dropped.set(key, next);
  while (dropped.size > MAX_ENTRIES) dropped.delete(dropped.keys().next().value as string);
}

function admit(v: CspViolation, key: string, state: ReportState, at: number): boolean {
  if (isProbe(v)) return state.probes.hit(ONE_KEY, at);
  if (!state.perKey.hit(key, at)) {
    addDropped(state.dropped, key);
    return false;
  }
  if (state.global.hit(ONE_KEY, at)) return true;
  state.droppedGlobal.n += 1;
  return false;
}

const isReportType = (type: string | null) => /^application\/(csp-report|json)\s*(;|$)/i.test(type ?? "");
const status = (code: number) => new Response(null, { status: code });

/**
 * 415 unless the content type is application/csp-report or application/json; 413 when content-length is over
 * MAX_REPORT_BYTES or the stream passes it; 400 when it isn't a report; else 204. A line is written when the probe
 * bucket (2 a minute), or the per-tuple limiter (1 a minute per `cspViolationKey`) and then the global limiter (20 a
 * minute), admit it. A per-tuple refusal adds to that key's `dropped`, written on its next line. A global refusal adds
 * to `droppedGlobal`, which is cumulative and is on every line.
 */
export async function receiveCspReport(request: Request, deps: Partial<ReportDeps> = {}): Promise<Response> {
  const d = { ...defaults(), ...deps };
  if (!isReportType(request.headers.get("content-type"))) return status(415);
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_REPORT_BYTES) return status(413);
  const body = await readBounded(request.body, MAX_REPORT_BYTES);
  if (body === null) return status(413);
  const violation = parseCspReport(body);
  if (!violation) return status(400);
  const now = d.now();
  const key = cspViolationKey(violation);
  if (admit(violation, key, d.state, now.getTime())) {
    const dropped = d.state.dropped.get(key) ?? 0;
    d.state.dropped.delete(key);
    d.write(cspViolationLine({ ...violation, dropped, droppedGlobal: d.state.droppedGlobal.n, now, app: d.app }));
  }
  return status(204);
}
