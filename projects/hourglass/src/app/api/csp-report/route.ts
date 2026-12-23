import { receiveCspReport } from "@/server/csp-report";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return receiveCspReport(request);
}
