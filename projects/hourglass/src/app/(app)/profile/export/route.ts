// GET /profile/export: the signed-in user's own time entries as a file (CLK-405). Whose rows go in it comes from the
// session, and nothing in the request is read. getContext() sends a signed-out caller to /login.
import type { NextRequest } from "next/server";
import { getContext } from "@/server/context";
import { myEntriesCsv, SHORTER } from "@/server/export/my-entries-csv";
import { headRefused, sendFile } from "@/server/export/send-file";

export async function GET(request: NextRequest) {
  const me = await getContext();
  return sendFile({ request, userId: me.user.id, advice: SHORTER, write: (add) => myEntriesCsv(me, add) });
}

export function HEAD() {
  return headRefused();
}
