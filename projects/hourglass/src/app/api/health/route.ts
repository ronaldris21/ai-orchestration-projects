import { billingHealth } from "@/server/billing";
import { checkDatabaseHealth } from "@/server/health";
import { mailHealth } from "@/server/mailer";
import { signInHealth } from "@/server/sign-in-methods";
import { purgeStatus } from "@/server/tombstone-purge";
import { workspacePurgeStatus } from "@/server/workspace-purge";

export const dynamic = "force-dynamic";

export async function GET() {
  const { httpStatus, body: database } = await checkDatabaseHealth({
    env: process.env.APP_ENV ?? "unknown",
    version: process.env.APP_VERSION ?? "unknown",
  });
  const body = { ...database, signIn: signInHealth() };
  const tombstonePurge = { lastDrainedAt: purgeStatus().lastDrainedAt };
  return Response.json({ ...body, tombstonePurge, workspacePurge: workspacePurgeStatus(), email: mailHealth(), billing: billingHealth() }, { status: httpStatus, headers: { "cache-control": "no-store" } });
}
