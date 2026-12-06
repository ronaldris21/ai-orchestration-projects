import { pingDatabase } from "@/db/client";
import { checkHealth } from "@/server/health";

export const dynamic = "force-dynamic";

export async function GET() {
  const { httpStatus, body } = await checkHealth(pingDatabase, {
    env: process.env.APP_ENV ?? "unknown",
    version: process.env.APP_VERSION ?? "unknown",
  });
  return Response.json(body, { status: httpStatus, headers: { "cache-control": "no-store" } });
}
