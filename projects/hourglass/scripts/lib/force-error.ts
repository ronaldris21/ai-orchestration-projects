// Forces real server errors on an app that runs against a database the caller owns, and checks what the server logged.
// Shared by tests/e2e/error-logging.spec.ts and scripts/prove-error-log.ts (CLK-71).
//
// The errors are real: the helper renames a table in the caller's own throwaway database, so the app's queries fail
// with Postgres's "relation does not exist" and drizzle's DrizzleQueryError, whose message carries every bound value.
// Never point `dbUrl` at a shared database.
import { randomBytes } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import postgres from "postgres";

export type Canaries = { email: string; name: string; password: string; text: string };

/** Values that must never reach a log line. Random hex in each, so they can't occur by chance. */
export function makeCanaries(): Canaries {
  const hex = () => randomBytes(6).toString("hex");
  return {
    email: `canary-${hex()}@canary.test`,
    name: `CanaryName${hex()}`,
    password: `canary-pass-${hex()}`,
    text: `CanaryText${hex()}`,
  };
}

const DIGEST = '[data-testid="error-digest"]';

async function signUpWithCanaries(page: Page, baseUrl: string, c: Canaries) {
  await page.goto(`${baseUrl}/signup`);
  await page.getByLabel("Your name").fill(c.name);
  await page.getByLabel("Email").fill(c.email);
  await page.getByLabel("Password").fill(c.password);
  await page.getByLabel("Workspace name").fill("Canary Workspace");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/tracker$/);
}

async function renameTable(dbUrl: string, from: string, to: string) {
  const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe(`alter table "${from}" rename to "${to}"`);
  } finally {
    await sql.end();
  }
}

/**
 * Signs up with canary values, then breaks the database twice: a server action fails (a client insert whose params
 * hold `c.text`) and a page render fails (the tracker's time entries). `renderDigest` is what the error boundary
 * shows for the render failure, or null when the boundary shows no digest.
 */
export async function forceServerErrors(
  page: Page,
  baseUrl: string,
  dbUrl: string,
  c: Canaries,
): Promise<{ renderDigest: string | null; cookieValues: string[] }> {
  await signUpWithCanaries(page, baseUrl, c);
  const cookieValues = (await page.context().cookies()).map((k) => k.value).filter((v) => v.length >= 16);

  await page.goto(`${baseUrl}/clients`);
  await expect(page.getByRole("heading", { level: 1, name: "Clients" })).toBeVisible();
  await renameTable(dbUrl, "clients", "clients_gone");
  await page.getByLabel("New client name").fill(c.text);
  const action = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/clients");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await action;

  await renameTable(dbUrl, "time_entries", "time_entries_gone");
  await page.goto(`${baseUrl}/tracker`);
  const renderDigest = await page
    .locator(DIGEST)
    .textContent({ timeout: 10_000 })
    .then((t) => t?.trim() || null)
    .catch(() => null);
  return { renderDigest, cookieValues };
}

const RAW_DB_TEXT = /Failed query|params:|Key \(/;

type Parsed = Record<string, unknown>;

function parseLine(line: string): Parsed | null {
  try {
    const v: unknown = JSON.parse(line);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Parsed) : null;
  } catch {
    return null;
  }
}

/** The numbers `pnpm prove:error-log` prints: how often each thing shows up in the captured output. */
export function logStats(output: string, o: { renderDigest: string | null; canaries: string[] }) {
  const lines = output.split("\n").map((l) => l.trim()).filter(Boolean);
  const text = lines.join("\n");
  return {
    digestLines: o.renderDigest ? lines.filter((l) => l.includes(o.renderDigest!)).length : 0,
    actionLines: lines.filter((l) => parseLine(l)?.routeType === "action").length,
    canaries: o.canaries.filter((v) => v && text.includes(v)).length,
    rawLines: lines.filter((l) => RAW_DB_TEXT.test(l)).length,
  };
}

/**
 * What the captured server output gets wrong, one entry per failed check; `[]` is a pass. Pass only what the server
 * printed since the run started: its start-up banner is Next's, not ours to format.
 *  (a) every non-empty line is a JSON object
 *  (b) the boundary's digest is in exactly one line: a render `request_error` with user and workspace IDs
 *  (c) the failed action logged a `request_error` with routeType "action"
 *  (d) no digest appears in two lines
 *  (e) no canary appears anywhere
 *  (f) no raw drizzle or Postgres text (`Failed query`, `params:`, `Key (`)
 */
export function logProblems(output: string, o: { renderDigest: string | null; canaries: string[] }): string[] {
  const lines = output.split("\n").map((l) => l.trim()).filter(Boolean);
  const problems: string[] = [];
  const parsed = lines.map(parseLine);

  const bad = lines.filter((_, i) => !parsed[i]);
  if (bad.length) problems.push(`(a) ${bad.length} of ${lines.length} lines are not JSON objects`);

  if (!o.renderDigest) problems.push("(b) the error boundary showed no digest");
  else {
    const hits = lines.map((l, i) => ({ l, p: parsed[i] })).filter((x) => x.l.includes(o.renderDigest!));
    const first = hits[0]?.p;
    if (hits.length !== 1) problems.push(`(b) the render digest is in ${hits.length} lines, want exactly 1`);
    else if (!first || first.evt !== "request_error" || first.routeType !== "render") problems.push("(b) the render digest's line is not a render request_error");
    else if (!first.userId || !first.workspaceId) problems.push("(b) the render request_error has no userId or workspaceId");
  }

  if (!parsed.some((p) => p?.evt === "request_error" && p.routeType === "action")) problems.push('(c) no request_error line with routeType "action"');

  const digests = parsed.flatMap((p) => (typeof p?.digest === "string" ? [p.digest] : []));
  for (const d of new Set(digests)) {
    const n = lines.filter((l) => l.includes(d)).length;
    if (n > 1) problems.push(`(d) digest ${d} appears in ${n} lines`);
  }

  const text = lines.join("\n");
  const leaked = o.canaries.filter((v) => v && text.includes(v));
  if (leaked.length) problems.push(`(e) ${leaked.length} canary value(s) in the output: ${leaked.map((v) => `${v.slice(0, 10)}…`).join(", ")}`);

  const raw = lines.filter((l) => RAW_DB_TEXT.test(l));
  if (raw.length) problems.push(`(f) ${raw.length} line(s) with raw database text`);
  return problems;
}
