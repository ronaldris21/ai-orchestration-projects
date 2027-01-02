import { createReportedSet, installConsoleWrapper, loggerFailureLine, requestErrorLine, secretValues, signInOffLine, uncaughtLine } from "@/lib/error-log";
import { refusedDigest, WORKSPACE_CHANGED, WORKSPACE_MISSING } from "@/lib/shown-workspace";

// Node runtime only (loaded by instrumentation.ts): process.stderr, process.on and the database lookup don't exist in edge.
const reported = createReportedSet({ distinct: [WORKSPACE_CHANGED, WORKSPACE_MISSING] });
const app = () => ({ version: process.env.APP_VERSION ?? "unknown", env: process.env.APP_ENV ?? "unknown" });

// stderr directly, so a line never goes through the console wrapper.
function write(line: string) {
  process.stderr.write(`${line}\n`);
}

export function installLogging() {
  installConsoleWrapper(console, {
    write,
    reported,
    secrets: secretValues(process.env),
    app: app(),
    onExit: (fn) => (process.once("exit", fn), () => void process.off("exit", fn)),
  });
  process.on("uncaughtExceptionMonitor", (err) => write(uncaughtLine(err, new Date(), app())));
}

export async function startPurger() {
  const { purgeExpiredTombstones, startTombstonePurger } = await import("@/server/tombstone-purge");
  const { purgeDeleted } = await import("@/server/workspace-purge");
  startTombstonePurger({ runOnce: () => purgeExpiredTombstones().finally(() => purgeDeleted({ write, app: app() })), write, app: app() });
}

/** Throws on a billing setting that is missing, wrong or not allowed here (CLK-456). */
export async function checkBilling() {
  (await import("@/server/plan")).billingSettings();
}

/** Throws on an email setting that is missing, wrong or not allowed here (CLK-452). */
export async function checkMail() {
  (await import("@/server/mailer")).mailer();
}

/** Throws when nobody could sign in, or a method has half of its settings (CLK-468). One line for each part that is off for want of them. */
export async function checkSignIn() {
  const { missingOf, signIn } = await import("@/server/sign-in-methods");
  for (const [part, state] of Object.entries(signIn())) {
    const missing = missingOf(state);
    if (missing.length > 0) write(signInOffLine({ part, missing, now: new Date(), app: app() }));
  }
}

export async function startMail() {
  (await import("@/server/mailer")).startMailWorker(write, app());
}

/** The jobs that handle what the payment provider sent (CLK-457). Nothing starts while billing is off. */
export async function startBilling() {
  (await import("@/server/plan")).startBilling(write);
}

export function exitBoot(): never {
  process.exit(1);
}

export type RequestInfo = { path: string; method: string; headers: NodeJS.Dict<string | string[]> };
export type ErrorContext = { routePath: string; routeType: string; renderSource?: string };

export async function reportRequestError(err: unknown, request: RequestInfo, context: ErrorContext) {
  // Marked before the first await: Next may report one error twice (RSC pass, then SSR pass) with the same digest,
  // and the console wrapper drops Next's own print of an error reported here.
  if (reported.has(err)) return;
  reported.add(err);
  // Another tab switched workspace: the person is told, and nothing is wrong here. A request that names none is logged.
  if (refusedDigest(err) === WORKSPACE_CHANGED) return;
  try {
    const { idsFromHeaders } = await import("@/server/error-context");
    const ids = await idsFromHeaders(request.headers);
    write(requestErrorLine({ err, method: request.method, routePath: context.routePath, routeType: context.routeType, renderSource: context.renderSource, ids, now: new Date(), app: app() }));
  } catch {
    const digest = (err as { digest?: unknown } | null)?.digest;
    write(loggerFailureLine({ digest: typeof digest === "string" ? digest : null, route: context.routePath, now: new Date(), app: app() }));
  }
}

/** For an error a route handler answers itself, so that Next never reports it: the line it would have. */
export function reportAnsweredError(err: unknown, request: Request, routePath: string) {
  const sent = { path: new URL(request.url).pathname, method: request.method, headers: Object.fromEntries(request.headers) };
  return reportRequestError(err, sent, { routePath, routeType: "route" });
}
