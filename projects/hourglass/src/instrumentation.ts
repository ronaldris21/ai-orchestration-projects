import type { Instrumentation } from "next";
import { requestErrorLine } from "@/lib/error-log";
import { rateLimitProfile } from "@/lib/rate-limit-profile";

const nodeRuntime = () => process.env.NEXT_RUNTIME === "nodejs";

// Runs once when the server starts. A misconfigured limiter profile, billing, email or sign-in setting stops the
// boot instead of serving with weak limits, giving plans away, losing mail or letting nobody in.
// Next only logs an error thrown here and keeps the process up, so exit explicitly.
export async function register() {
  if (nodeRuntime()) (await import("./instrumentation-node")).installLogging();
  try {
    rateLimitProfile(process.env);
    if (nodeRuntime()) await (await import("./instrumentation-node")).checkBilling();
    if (nodeRuntime()) await (await import("./instrumentation-node")).checkMail();
    if (nodeRuntime()) await (await import("./instrumentation-node")).checkSignIn();
  } catch (err) {
    console.error(`hourglass: refusing to start: ${err instanceof Error ? err.message : String(err)}`);
    if (nodeRuntime()) (await import("./instrumentation-node")).exitBoot();
    throw err;
  }
  if (nodeRuntime()) await (await import("./instrumentation-node")).startPurger();
  if (nodeRuntime()) await (await import("./instrumentation-node")).startMail();
  if (nodeRuntime()) await (await import("./instrumentation-node")).startBilling();
}

// One line per server error: route pattern (never the concrete path, which has query strings and invite tokens),
// digest, user and workspace IDs. No message, no request body, no headers. See docs/operations.md → "Logs".
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (nodeRuntime()) return (await import("./instrumentation-node")).reportRequestError(err, request, context);
  const ids = { userId: null, workspaceId: null, idsError: null };
  const app = { version: process.env.APP_VERSION ?? "unknown", env: process.env.APP_ENV ?? "unknown" };
  console.error(requestErrorLine({ err, method: request.method, routePath: context.routePath, routeType: context.routeType, renderSource: context.renderSource, ids, now: new Date(), app }));
};
