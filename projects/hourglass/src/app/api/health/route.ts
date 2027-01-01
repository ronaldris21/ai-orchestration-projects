import { billingStatus } from "@/server/billing";
import { checkDatabaseHealth } from "@/server/health";
import { purgeStatus } from "@/server/tombstone-purge";

export const dynamic = "force-dynamic";

export async function GET() {
  const { httpStatus, body } = await checkDatabaseHealth({
    env: process.env.APP_ENV ?? "unknown",
    version: process.env.APP_VERSION ?? "unknown",
  });
  const tombstonePurge = { lastDrainedAt: purgeStatus().lastDrainedAt };
  return Response.json({ ...body, tombstonePurge, billing: billingStatus() }, { status: httpStatus, headers: { "cache-control": "no-store" } });
}
