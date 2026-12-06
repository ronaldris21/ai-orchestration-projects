import { getDb } from "@/db/client";
import { appMeta } from "@/db/schema";

export default async function Page() {
  const rows = await getDb().select().from(appMeta);
  return <p>{rows.length}</p>;
}
