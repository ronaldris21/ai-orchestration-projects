import { rateLimitProfile } from "@/lib/rate-limit-profile";

// Runs once when the server starts. A misconfigured limiter profile stops the boot instead of serving with weak limits.
// Next only logs an error thrown here and keeps the process up, so exit explicitly.
export function register() {
  try {
    rateLimitProfile(process.env);
  } catch (err) {
    console.error(`hourglass: refusing to start: ${err instanceof Error ? err.message : String(err)}`);
    if (process.env.NEXT_RUNTIME === "nodejs") process.exit(1);
    throw err;
  }
}
