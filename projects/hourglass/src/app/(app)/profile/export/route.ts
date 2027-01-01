// GET /profile/export?workspace=…: the signed-in user's own time entries as a file (CLK-405). Whose rows go in it comes
// from the session. The address only says which workspace the page it was on shows, and another one than the session's
// is refused (CLK-379). getContext() sends a signed-out caller to /login.
import type { NextRequest } from "next/server";
import { getContext } from "@/server/context";
import { myEntriesCsv, SHORTER } from "@/server/export/my-entries-csv";
import { headRefused, linkedWorkspace, refuseLink, sendFile } from "@/server/export/send-file";

const REFUSED_LINK = {
  other: "This link is for a workspace you are not in now. Open your profile again and download from there.",
  unnamed: "This link doesn't say which workspace it is for. Open your profile and download from there.",
};

export async function GET(request: NextRequest) {
  let me;
  try {
    me = await getContext({ workspaceId: linkedWorkspace.parse(request.nextUrl.searchParams.get("workspace")) });
  } catch (err) {
    return refuseLink(err, request, "/(app)/profile/export", REFUSED_LINK);
  }
  return sendFile({ request, userId: me.user.id, advice: SHORTER, write: (add) => myEntriesCsv(me, add) });
}

export function HEAD() {
  return headRefused();
}
