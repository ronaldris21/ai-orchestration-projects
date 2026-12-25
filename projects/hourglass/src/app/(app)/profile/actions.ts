"use server";

// The Profile page's download of the signed-in user's own time entries (CLK-405). It takes no argument: whose rows go in
// the file comes from the session, through getContext() in myEntriesCsv(), which sends a signed-out caller to /login.
import { myEntriesCsv, type MyEntriesFile } from "@/server/export/my-entries-csv";

export async function downloadMyEntries(): Promise<MyEntriesFile> {
  return myEntriesCsv();
}
